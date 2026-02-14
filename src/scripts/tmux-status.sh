#!/usr/bin/env bash
# tmux-status.sh — Live token usage for conductor tmux status bar
# Usage: tmux-status.sh <project-dir> [start-epoch]
#
# Finds Claude Code JSONL session files for the project and all worktrees,
# sums token usage across all sessions, and outputs a formatted status string.

set -uo pipefail

PROJECT_DIR="${1:-}"
START_EPOCH="${2:-}"

if [ -z "$PROJECT_DIR" ]; then
  echo "no project"
  exit 0
fi

CLAUDE_DIR="$HOME/.claude/projects"

if [ ! -d "$CLAUDE_DIR" ]; then
  echo "waiting..."
  exit 0
fi

# Encode a path for Claude's directory format: /foo/bar -> -foo-bar
encode_path() {
  echo "$1" | tr '/.' '-'
}

# Format number with k/M suffix
format_num() {
  local n=$1
  if [ "$n" -ge 1000000 ]; then
    awk "BEGIN {printf \"%.1fM\", $n/1000000}"
  elif [ "$n" -ge 1000 ]; then
    awk "BEGIN {printf \"%.0fk\", $n/1000}"
  else
    echo "${n}"
  fi
}

# Format elapsed time from epoch
format_elapsed() {
  local start=$1
  local now
  now=$(date +%s)
  local diff=$((now - start))
  local hours=$((diff / 3600))
  local mins=$(( (diff % 3600) / 60 ))
  if [ "$hours" -gt 0 ]; then
    printf "%dh%02dm" "$hours" "$mins"
  else
    printf "%dm" "$mins"
  fi
}

# Platform-aware file time helpers
# get_birth: returns file birth (creation) time as epoch seconds
# get_mtime: returns file modification time as epoch seconds
if [[ "$OSTYPE" == "darwin"* ]]; then
  get_birth() { stat -f %B "$1" 2>/dev/null || echo 0; }
  get_mtime() { stat -f %m "$1" 2>/dev/null || echo 0; }
else
  get_birth() {
    local b
    b=$(stat -c %W "$1" 2>/dev/null || echo 0)
    # If birth time unavailable (0), fall back to mtime
    if [ "$b" = "0" ]; then
      stat -c %Y "$1" 2>/dev/null || echo 0
    else
      echo "$b"
    fi
  }
  get_mtime() { stat -c %Y "$1" 2>/dev/null || echo 0; }
fi

# Collect all Claude JSONL directories to search
SEARCH_DIRS=()

# Main project dir
ENCODED_MAIN=$(encode_path "$PROJECT_DIR")
if [ -d "$CLAUDE_DIR/$ENCODED_MAIN" ]; then
  SEARCH_DIRS+=("$CLAUDE_DIR/$ENCODED_MAIN")
fi

# Worktree dirs — find via prefix matching on ~/.claude/projects/
# (/.worktrees/ encodes to --worktrees- since both / and . become -)
for dir in "$CLAUDE_DIR/${ENCODED_MAIN}--worktrees-"*; do
  [ -d "$dir" ] && SEARCH_DIRS+=("$dir")
done

if [ ${#SEARCH_DIRS[@]} -eq 0 ]; then
  echo "waiting..."
  exit 0
fi

# Find JSONL files — filter by birth time if START_EPOCH is provided
JSONL_FILES=()
NOW=$(date +%s)
if [ -n "$START_EPOCH" ] && [ "$START_EPOCH" -gt 0 ] 2>/dev/null; then
  # Use birth-time filtering: only include files created after START_EPOCH
  for dir in "${SEARCH_DIRS[@]}"; do
    for f in "$dir"/*.jsonl "$dir"/**/*.jsonl; do
      [ -f "$f" ] || continue
      birth=$(get_birth "$f")
      if [ "$birth" -ge "$START_EPOCH" ]; then
        JSONL_FILES+=("$f")
      fi
    done
  done
else
  # Fallback: no epoch provided, use modification time (last 2 hours)
  for dir in "${SEARCH_DIRS[@]}"; do
    while IFS= read -r f; do
      [ -n "$f" ] && JSONL_FILES+=("$f")
    done < <(find "$dir" -maxdepth 2 -name "*.jsonl" -mmin -120 2>/dev/null || true)
  done
fi

if [ ${#JSONL_FILES[@]} -eq 0 ]; then
  echo "no data"
  exit 0
fi

# Count active children via prefix matching on ~/.claude/projects/
ACTIVE_CHILDREN=0
FIVE_MIN_AGO=$((NOW - 300))
for dir in "$CLAUDE_DIR/${ENCODED_MAIN}--worktrees-"*; do
  [ -d "$dir" ] || continue
  found_active=0
  if [ -n "$START_EPOCH" ] && [ "$START_EPOCH" -gt 0 ] 2>/dev/null; then
    # Birth-time filter + recent modification check
    for f in "$dir"/*.jsonl "$dir"/**/*.jsonl; do
      [ -f "$f" ] || continue
      birth=$(get_birth "$f")
      if [ "$birth" -ge "$START_EPOCH" ]; then
        mtime=$(get_mtime "$f")
        if [ "$mtime" -ge "$FIVE_MIN_AGO" ]; then
          found_active=1
          break
        fi
      fi
    done
  else
    # Fallback: just check modification time
    recent=$(find "$dir" -maxdepth 2 -name "*.jsonl" -mmin -5 2>/dev/null | head -1)
    [ -n "$recent" ] && found_active=1
  fi
  if [ "$found_active" -eq 1 ]; then
    ACTIVE_CHILDREN=$((ACTIVE_CHILDREN + 1))
  fi
done

# Sum token usage from all JSONL files in a single awk pass
# grep for lines containing "input_tokens" (only assistant messages have usage)
# then awk extracts all 4 token fields
read -r INP OUT CREAD CCREATE <<< $(
  grep -h '"input_tokens"' "${JSONL_FILES[@]}" 2>/dev/null | awk '
  {
    s = $0

    # input_tokens
    if (match(s, /"input_tokens" *: *[0-9]+/)) {
      v = substr(s, RSTART, RLENGTH)
      gsub(/[^0-9]/, "", v)
      inp += v
    }

    # output_tokens
    if (match(s, /"output_tokens" *: *[0-9]+/)) {
      v = substr(s, RSTART, RLENGTH)
      gsub(/[^0-9]/, "", v)
      out += v
    }

    # cache_read_input_tokens
    if (match(s, /"cache_read_input_tokens" *: *[0-9]+/)) {
      v = substr(s, RSTART, RLENGTH)
      gsub(/[^0-9]/, "", v)
      cread += v
    }

    # cache_creation_input_tokens
    if (match(s, /"cache_creation_input_tokens" *: *[0-9]+/)) {
      v = substr(s, RSTART, RLENGTH)
      gsub(/[^0-9]/, "", v)
      ccreate += v
    }
  }
  END { print inp+0, out+0, cread+0, ccreate+0 }
  '
)

# Default to 0 if parsing failed
INP=${INP:-0}
OUT=${OUT:-0}
CREAD=${CREAD:-0}
CCREATE=${CCREATE:-0}

# Total cache = read + creation
CACHE=$((CREAD + CCREATE))

# Format output
F_INP=$(format_num "$INP")
F_OUT=$(format_num "$OUT")
F_CACHE=$(format_num "$CACHE")

# Build status string
STATUS="IN:${F_INP} OUT:${F_OUT} CACHE:${F_CACHE}"

# Add children count
if [ "$ACTIVE_CHILDREN" -gt 0 ]; then
  STATUS="${STATUS} | ${ACTIVE_CHILDREN} active"
fi

# Add elapsed time if start epoch provided
if [ -n "$START_EPOCH" ] && [ "$START_EPOCH" -gt 0 ] 2>/dev/null; then
  ELAPSED=$(format_elapsed "$START_EPOCH")
  STATUS="${STATUS} | ${ELAPSED}"
fi

echo "$STATUS"
