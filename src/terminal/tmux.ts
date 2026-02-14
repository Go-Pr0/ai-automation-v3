/**
 * TMUX Pane Management
 *
 * LAYOUT STRUCTURE:
 * ┌─────────────────┬──────────────────┬──────────────────┬──────────────────┐
 * │                 │                  │                  │                  │
 * │      META       │    WORKER 1      │    WORKER 4      │      DEBUG       │
 * │   (full height) │                  │                  │                  │
 * │                 ├──────────────────┼──────────────────├──────────────────┤
 * │                 │    WORKER 2      │    WORKER 5      │  VERIFIER (opt)  │
 * │                 ├──────────────────┼──────────────────┴──────────────────┤
 * │                 │    WORKER 3      │    WORKER 6      │                  │
 * └─────────────────┴──────────────────┴──────────────────┴──────────────────┘
 *
 * RULES:
 * 1. Left Column: Meta orchestrator (pane 0)
 * 2. Worker Columns (Dynamic, max 6 workers across 2 columns):
 *    - Workers 1-3 in Column 1 (stacked vertically)
 *    - Workers 4-6 in Column 2 (stacked vertically)
 * 3. Interactive Columns (Debug, Quick-fix, Project Planner):
 *    - Each interactive session gets its own full-height column
 *    - Verifier splits below parent debug pane if spawned
 */
import path from "node:path";
import fs from "node:fs";
import { execSync } from "node:child_process";
import { clog, clogError } from "../utils/file-logger.js";
import { CONDUCTOR_DIST_DIR, getTmuxSession } from "../config.js";

// ═══════════════════════════════════════════════════════════════════
// CORE EXEC UTILITIES
// ═══════════════════════════════════════════════════════════════════

function exec(cmd: string): string {
  return execSync(cmd, { encoding: "utf-8", stdio: ["pipe", "pipe", "pipe"] }).trim();
}

function execWithStderr(cmd: string): { stdout: string; stderr: string } {
  try {
    const stdout = execSync(cmd, { encoding: "utf-8", stdio: ["pipe", "pipe", "pipe"] }).trim();
    return { stdout, stderr: "" };
  } catch (err: unknown) {
    const e = err as { stdout?: string; stderr?: string; message?: string };
    return { stdout: e.stdout?.trim() ?? "", stderr: e.stderr?.trim() ?? e.message ?? "unknown error" };
  }
}

function execQuiet(cmd: string): boolean {
  try {
    execSync(cmd, { encoding: "utf-8", stdio: ["pipe", "pipe", "pipe"] });
    return true;
  } catch {
    return false;
  }
}

// ═══════════════════════════════════════════════════════════════════
// SESSION MANAGEMENT
// ═══════════════════════════════════════════════════════════════════

export function hasSession(name: string): boolean {
  const result = execQuiet(`tmux has-session -t ${name} 2>/dev/null`);
  clog("tmux:hasSession", `session=${name} exists=${result}`);
  return result;
}

function createSession(name: string): void {
  clog("tmux:createSession", `creating session: ${name}`);
  exec(`tmux new-session -d -s ${name}`);
  // Don't set mouse mode explicitly - inherit from global config or defaults.
  // Local environments (macOS with mouse on) work fine with scrolling.
  // Remote environments (Pi) handle mouse mode in the outer wrapper session.
  execQuiet(`tmux set-option -t ${name} pane-border-status top`);
  execQuiet(`tmux set-option -t ${name} pane-border-format " #{pane_index}: #{pane_title} (#{pane_pid}) "`);
  clog("tmux:createSession", `session ${name} created`);
}

export function ensureSession(name: string): void {
  const existed = hasSession(name);
  clog("tmux:ensureSession", `session=${name} existed=${existed}`);
  if (!existed) {
    createSession(name);
  }
  // Don't override mouse mode - let it inherit from environment
}

export function killSession(name: string): void {
  clog("tmux:killSession", `killing session: ${name}`);
  const existed = hasSession(name);
  execQuiet(`tmux kill-session -t ${name}`);
  clog("tmux:killSession", `session ${name} kill attempted (existed=${existed})`);
}

// ═══════════════════════════════════════════════════════════════════
// PANE STATE TRACKING
// ═══════════════════════════════════════════════════════════════════

interface LayoutState {
  // Worker tracking (max 6 across 2 columns)
  workerPaneIds: string[];
  workerColumn1PaneIds: string[]; // Workers 1-3 in first column
  workerColumn2PaneIds: string[]; // Workers 4-6 in second column
  // Interactive panes (debug, quick-fix) - unlimited, each gets own column
  interactivePaneIds: string[];
  // Debug verifier tracking (spawns below parent debug pane)
  debugVerifierPaneIds: Map<string, string>; // parentPaneId -> verifierPaneId
}

const layoutStates: Map<string, LayoutState> = new Map();

function getLayoutState(session: string): LayoutState {
  let state = layoutStates.get(session);
  if (!state) {
    state = {
      workerPaneIds: [],
      workerColumn1PaneIds: [],
      workerColumn2PaneIds: [],
      interactivePaneIds: [],
      debugVerifierPaneIds: new Map(),
    };
    layoutStates.set(session, state);
  }
  return state;
}

export function clearLayoutState(session: string): void {
  layoutStates.delete(session);
  clog("tmux:clearLayoutState", `cleared layout state for ${session}`);
}

// ═══════════════════════════════════════════════════════════════════
// PANE UTILITIES
// ═══════════════════════════════════════════════════════════════════

export function paneExists(paneId: string): boolean {
  try {
    exec(`tmux list-panes -t ${paneId} -F "#{pane_id}"`);
    return true;
  } catch {
    return false;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function ensurePaneKilled(paneId: string): Promise<boolean> {
  const tag = "tmux:ensurePaneKilled";

  if (!paneExists(paneId)) {
    clog(tag, `pane=${paneId} already gone`);
    return true;
  }

  // Graceful: send C-c
  clog(tag, `pane=${paneId} sending C-c for graceful shutdown`);
  try {
    execSync(`tmux send-keys -t ${paneId} C-c`, { encoding: "utf-8", stdio: ["pipe", "pipe", "pipe"] });
  } catch {
    if (!paneExists(paneId)) return true;
  }

  // Poll for up to 2 seconds
  for (let i = 0; i < 4; i++) {
    await sleep(500);
    if (!paneExists(paneId)) {
      clog(tag, `pane=${paneId} exited gracefully after ${(i + 1) * 500}ms`);
      return true;
    }
  }

  // Force: kill-pane
  clog(tag, `pane=${paneId} still alive after grace period, force-killing`);
  try {
    execSync(`tmux kill-pane -t ${paneId}`, { encoding: "utf-8", stdio: ["pipe", "pipe", "pipe"] });
  } catch {
    // May fail if pane died between check and kill
  }

  await sleep(200);
  if (!paneExists(paneId)) {
    clog(tag, `pane=${paneId} force-killed successfully`);
    return true;
  }

  // Last resort: kill process by PID
  clog(tag, `pane=${paneId} survived kill-pane, trying SIGKILL on PID`);
  try {
    const output = execSync(`tmux list-panes -t ${paneId} -F "#{pane_pid}"`, {
      encoding: "utf-8",
      stdio: ["pipe", "pipe", "pipe"],
    }).trim();
    const pid = parseInt(output, 10);
    if (!isNaN(pid) && pid > 0) {
      try { process.kill(pid, "SIGKILL"); } catch { /* process may be dead */ }
      await sleep(300);
    }
  } catch { /* pane info unavailable */ }

  const gone = !paneExists(paneId);
  if (gone) {
    clog(tag, `pane=${paneId} killed via SIGKILL`);
  } else {
    clogError(tag, `pane=${paneId} COULD NOT BE KILLED — manual intervention required`, new Error("pane unkillable"));
  }
  return gone;
}

export function listAllPanes(session: string): string {
  try {
    return exec(`tmux list-panes -s -t ${session} -F "#{window_name}.#{pane_index} pid=#{pane_pid} cmd=#{pane_current_command} dead=#{pane_dead}"`);
  } catch {
    return "(failed to list panes)";
  }
}

export function getPaneCount(session: string, windowName: string): number {
  try {
    const output = exec(`tmux list-panes -t ${session}:${windowName} -F "#{pane_id}"`);
    const ids = output.split("\n").filter((line) => line.trim());
    clog("tmux:getPaneCount", `session=${session} window=${windowName} count=${ids.length}`);
    return ids.length;
  } catch {
    clog("tmux:getPaneCount", `session=${session} window=${windowName} count=0 (error)`);
    return 0;
  }
}

// ═══════════════════════════════════════════════════════════════════
// WINDOW CREATION (Initial setup)
// ═══════════════════════════════════════════════════════════════════

export function createWindowWithCommand(session: string, name: string, cwd: string, shellCommand: string): string {
  clog("tmux:createWindowWithCommand", `session=${session} window=${name} cwd=${cwd}`);
  const escaped = shellCommand.replace(/'/g, "'\\''");
  const tmuxCmd = `tmux new-window -t ${session} -n ${name} -c ${JSON.stringify(cwd)} '${escaped}'`;
  exec(tmuxCmd);
  const { stdout: panes } = execWithStderr(`tmux list-panes -t ${session}:${name} -F "#{pane_index} #{pane_pid}"`);
  clog("tmux:createWindowWithCommand", `panes after creation: ${panes}`);
  return `${session}:${name}`;
}

export function createPaneWithCommand(
  session: string,
  windowName: string,
  cwd: string,
  shellCommand: string,
  vertical: boolean = true,
): { target: string; paneId: string } {
  clog("tmux:createPaneWithCommand", `session=${session} window=${windowName} vertical=${vertical}`);
  const escaped = shellCommand.replace(/'/g, "'\\''");
  const splitFlag = vertical ? "-h" : "-v";
  const tmuxCmd = `tmux split-window -t ${session}:${windowName} ${splitFlag} -c ${JSON.stringify(cwd)} -P -F "#{pane_id}" '${escaped}'`;
  const paneId = exec(tmuxCmd);
  clog("tmux:createPaneWithCommand", `created pane id=${paneId}`);
  return { target: `${session}:${windowName}`, paneId };
}

// ═══════════════════════════════════════════════════════════════════
// LEFT COLUMN SETUP (Meta only)
// ═══════════════════════════════════════════════════════════════════

export function setupLeftColumnLayout(session: string, _projectDir: string): void {
  clog("tmux:setupLeftColumnLayout", `session=${session}`);
  // Initialize layout state
  const state = getLayoutState(session);
  state.workerPaneIds = [];
  state.workerColumn1PaneIds = [];
  state.workerColumn2PaneIds = [];
  state.interactivePaneIds = [];
  state.debugVerifierPaneIds.clear();

  // Meta is pane 0 and takes full height of left column
  clog("tmux:setupLeftColumnLayout", `left column initialized (meta=full height)`);
}

// ═══════════════════════════════════════════════════════════════════
// WORKER PANE CREATION (Dynamic 2-column layout)
// ═══════════════════════════════════════════════════════════════════

const MAX_WORKERS = 6;
const WORKERS_PER_COLUMN = 3;

/**
 * Create a worker pane in the appropriate column.
 *
 * Layout rules:
 * - Workers 1-3 go in column 1 (first worker column)
 * - Workers 4-6 go in column 2 (second worker column)
 * - Workers stack vertically within their column
 * - New columns use -f flag to create FULL-HEIGHT splits
 */
export function createWorkerPane(
  session: string,
  windowName: string,
  cwd: string,
  shellCommand: string,
): { target: string; paneId: string } | null {
  const state = getLayoutState(session);

  // Purge dead panes from tracking (sessions that completed kill their panes
  // but don't update layout tracking)
  state.workerPaneIds = state.workerPaneIds.filter(id => paneExists(id));
  state.workerColumn1PaneIds = state.workerColumn1PaneIds.filter(id => paneExists(id));
  state.workerColumn2PaneIds = state.workerColumn2PaneIds.filter(id => paneExists(id));

  const workerCount = state.workerPaneIds.length;

  if (workerCount >= MAX_WORKERS) {
    clog("tmux:createWorkerPane", `max workers (${MAX_WORKERS}) reached, cannot create more`);
    return null;
  }

  clog("tmux:createWorkerPane", `creating worker ${workerCount + 1}/${MAX_WORKERS} (live panes after purge)`);
  const escaped = shellCommand.replace(/'/g, "'\\''");
  const target = `${session}:${windowName}`;

  let paneId: string;

  if (workerCount < WORKERS_PER_COLUMN) {
    // Column 1: Workers 1-3
    if (state.workerColumn1PaneIds.length === 0) {
      clog("tmux:createWorkerPane", `creating worker column 1 via full-height split`);
      paneId = exec(`tmux split-window -t ${target} -fh -c ${JSON.stringify(cwd)} -P -F "#{pane_id}" '${escaped}'`);
    } else {
      const lastPane = state.workerColumn1PaneIds[state.workerColumn1PaneIds.length - 1];
      clog("tmux:createWorkerPane", `stacking worker in column 1 below ${lastPane}`);
      paneId = exec(`tmux split-window -t ${lastPane} -v -c ${JSON.stringify(cwd)} -P -F "#{pane_id}" '${escaped}'`);
    }
    state.workerColumn1PaneIds.push(paneId);
  } else {
    // Column 2: Workers 4-6
    if (state.workerColumn2PaneIds.length === 0) {
      clog("tmux:createWorkerPane", `creating worker column 2 via full-height split`);
      paneId = exec(`tmux split-window -t ${target} -fh -c ${JSON.stringify(cwd)} -P -F "#{pane_id}" '${escaped}'`);
    } else {
      const lastPane = state.workerColumn2PaneIds[state.workerColumn2PaneIds.length - 1];
      clog("tmux:createWorkerPane", `stacking worker in column 2 below ${lastPane}`);
      paneId = exec(`tmux split-window -t ${lastPane} -v -c ${JSON.stringify(cwd)} -P -F "#{pane_id}" '${escaped}'`);
    }
    state.workerColumn2PaneIds.push(paneId);
  }

  state.workerPaneIds.push(paneId);
  clog("tmux:createWorkerPane", `created worker pane ${paneId} (total: ${state.workerPaneIds.length})`);

  // Rebalance layout after adding worker
  rebalanceLayout(session, windowName);

  return { target: `${session}:${windowName}`, paneId };
}

/**
 * Remove a worker pane and update tracking.
 */
export function removeWorkerPane(session: string, paneId: string): void {
  const state = getLayoutState(session);

  // Remove from tracking arrays
  state.workerPaneIds = state.workerPaneIds.filter(id => id !== paneId);
  state.workerColumn1PaneIds = state.workerColumn1PaneIds.filter(id => id !== paneId);
  state.workerColumn2PaneIds = state.workerColumn2PaneIds.filter(id => id !== paneId);

  clog("tmux:removeWorkerPane", `removed worker ${paneId} from tracking (remaining: ${state.workerPaneIds.length})`);
}

// ═══════════════════════════════════════════════════════════════════
// INTERACTIVE PANE CREATION (Debug, Quick-Fix - unlimited, each gets own column)
// ═══════════════════════════════════════════════════════════════════

/**
 * Create an interactive pane (debug or quick-fix) as a full-height column.
 * Supports unlimited interactive panes - all columns share space equally.
 */
export function createInteractivePane(
  session: string,
  windowName: string,
  cwd: string,
  shellCommand: string,
): { target: string; paneId: string } {
  const state = getLayoutState(session);

  clog("tmux:createInteractivePane", `creating interactive pane (full-height column)`);
  const escaped = shellCommand.replace(/'/g, "'\\''");

  // Use -fh to create a FULL-HEIGHT horizontal split that spans the entire window
  const target = `${session}:${windowName}`;
  const paneId = exec(`tmux split-window -t ${target} -fh -c ${JSON.stringify(cwd)} -P -F "#{pane_id}" '${escaped}'`);

  state.interactivePaneIds.push(paneId);
  clog("tmux:createInteractivePane", `created interactive pane ${paneId} (total: ${state.interactivePaneIds.length})`);

  // Rebalance layout to distribute all columns equally
  rebalanceLayout(session, windowName);

  return { target: `${session}:${windowName}`, paneId };
}

/**
 * Remove an interactive pane from tracking.
 */
export function removeInteractivePane(session: string, paneId: string): void {
  const state = getLayoutState(session);
  state.interactivePaneIds = state.interactivePaneIds.filter(id => id !== paneId);
  // Also remove any verifier associated with this pane
  state.debugVerifierPaneIds.delete(paneId);
  clog("tmux:removeInteractivePane", `removed interactive pane ${paneId} (remaining: ${state.interactivePaneIds.length})`);
}

export function isInteractivePane(session: string, paneId: string): boolean {
  const state = getLayoutState(session);
  return state.interactivePaneIds.includes(paneId);
}

/**
 * Create the debug verifier pane below the parent debug pane.
 * @param parentPaneId - The pane ID of the debug pane (from persisted state)
 */
export function createDebugVerifierPane(
  session: string,
  windowName: string,
  cwd: string,
  shellCommand: string,
  parentPaneId: string,
): { target: string; paneId: string } | null {
  const state = getLayoutState(session);

  // Verify the provided parent pane exists
  if (!paneExists(parentPaneId)) {
    clog("tmux:createDebugVerifierPane", `parent pane ${parentPaneId} does not exist`);
    return null;
  }

  // Check if this parent already has a verifier
  const existingVerifier = state.debugVerifierPaneIds.get(parentPaneId);
  if (existingVerifier && paneExists(existingVerifier)) {
    clog("tmux:createDebugVerifierPane", `verifier already exists for ${parentPaneId}: ${existingVerifier}`);
    return { target: `${session}:${windowName}`, paneId: existingVerifier };
  }

  clog("tmux:createDebugVerifierPane", `creating verifier pane below ${parentPaneId}`);
  const escaped = shellCommand.replace(/'/g, "'\\''");

  // Split vertically from parent pane
  const paneId = exec(`tmux split-window -t ${parentPaneId} -v -c ${JSON.stringify(cwd)} -P -F "#{pane_id}" '${escaped}'`);

  state.debugVerifierPaneIds.set(parentPaneId, paneId);
  clog("tmux:createDebugVerifierPane", `created debug verifier pane ${paneId}`);

  return { target: `${session}:${windowName}`, paneId };
}

/**
 * Remove the debug verifier pane for a specific parent.
 */
export function removeDebugVerifierPane(session: string, parentPaneId?: string): void {
  const state = getLayoutState(session);
  if (parentPaneId) {
    state.debugVerifierPaneIds.delete(parentPaneId);
    clog("tmux:removeDebugVerifierPane", `cleared verifier for parent ${parentPaneId}`);
  } else {
    // Clear all verifiers (legacy compatibility)
    state.debugVerifierPaneIds.clear();
    clog("tmux:removeDebugVerifierPane", `cleared all verifier tracking`);
  }
}

// Legacy aliases for backward compatibility
export const createDebugPane = createInteractivePane;
export function removeDebugPane(session: string): void {
  // Legacy - now a no-op since we track by pane ID
  clog("tmux:removeDebugPane", `(legacy) called - use removeInteractivePane instead`);
}

export function getDebugPaneId(session: string): string | null {
  // Legacy - return first interactive pane if any
  const state = getLayoutState(session);
  return state.interactivePaneIds[0] ?? null;
}

// ═══════════════════════════════════════════════════════════════════
// LAYOUT REBALANCING
// ═══════════════════════════════════════════════════════════════════

function rebalanceLayout(session: string, windowName: string): void {
  const state = getLayoutState(session);
  const target = `${session}:${windowName}`;

  // Count active columns
  const hasWorkerCol1 = state.workerColumn1PaneIds.length > 0;
  const hasWorkerCol2 = state.workerColumn2PaneIds.length > 0;

  // Filter interactive panes to only those that still exist
  const liveInteractivePanes = state.interactivePaneIds.filter(id => paneExists(id));
  state.interactivePaneIds = liveInteractivePanes; // Update state

  // Build list of column representative panes (first pane in each column)
  // We resize the first pane of each column - tmux applies width to entire column
  const columnPanes: string[] = [];

  // Left column is always present (pane 0 = meta)
  columnPanes.push(`${target}.0`);

  if (hasWorkerCol1) {
    columnPanes.push(state.workerColumn1PaneIds[0]);
  }
  if (hasWorkerCol2) {
    columnPanes.push(state.workerColumn2PaneIds[0]);
  }

  // Each interactive pane (debug/quick-fix) is its own column
  for (const paneId of liveInteractivePanes) {
    columnPanes.push(paneId);
  }

  const columnCount = columnPanes.length;
  const equalWidth = Math.floor(100 / columnCount);

  clog("tmux:rebalanceLayout", `${columnCount} columns (${liveInteractivePanes.length} interactive), each gets ${equalWidth}%`);

  // Resize each column to equal width
  for (const paneId of columnPanes) {
    execQuiet(`tmux resize-pane -t ${paneId} -x ${equalWidth}%`);
  }

  // Equalize heights within each worker column
  if (hasWorkerCol1 && state.workerColumn1PaneIds.length > 1) {
    const heightPct = Math.floor(100 / state.workerColumn1PaneIds.length);
    for (const paneId of state.workerColumn1PaneIds) {
      execQuiet(`tmux resize-pane -t ${paneId} -y ${heightPct}%`);
    }
  }
  if (hasWorkerCol2 && state.workerColumn2PaneIds.length > 1) {
    const heightPct = Math.floor(100 / state.workerColumn2PaneIds.length);
    for (const paneId of state.workerColumn2PaneIds) {
      execQuiet(`tmux resize-pane -t ${paneId} -y ${heightPct}%`);
    }
  }

  // Handle debug verifiers (50/50 split with their parent)
  for (const [parentId, verifierId] of state.debugVerifierPaneIds) {
    if (paneExists(parentId) && paneExists(verifierId)) {
      execQuiet(`tmux resize-pane -t ${parentId} -y 50%`);
    }
  }
}

// ═══════════════════════════════════════════════════════════════════
// LEGACY COMPATIBILITY (createChildPane maps to createWorkerPane)
// ═══════════════════════════════════════════════════════════════════

/**
 * Create a child pane (legacy API, maps to createWorkerPane).
 */
export function createChildPane(
  session: string,
  windowName: string,
  cwd: string,
  shellCommand: string,
): { target: string; paneId: string } {
  const result = createWorkerPane(session, windowName, cwd, shellCommand);
  if (!result) {
    // Fallback: if max workers reached, just split from pane 0
    clog("tmux:createChildPane", `fallback: max workers reached, splitting from pane 0`);
    const escaped = shellCommand.replace(/'/g, "'\\''");
    const paneId = exec(`tmux split-window -t ${session}:${windowName}.0 -h -c ${JSON.stringify(cwd)} -P -F "#{pane_id}" '${escaped}'`);
    return { target: `${session}:${windowName}`, paneId };
  }
  return result;
}

/**
 * Clear child pane tracking (legacy API).
 */
export function clearChildPaneTracking(session: string): void {
  clearLayoutState(session);
}

// ═══════════════════════════════════════════════════════════════════
// PIPE COMMUNICATION
// ═══════════════════════════════════════════════════════════════════

export function sendToPipe(pipePath: string, message: string): void {
  clog("tmux:sendToPipe", `pipe=${pipePath} message=${message.slice(0, 200)}`);
  const escaped = message.replace(/'/g, "'\\''");
  const p = JSON.stringify(pipePath);
  execSync(
    [
      `for i in $(seq 1 60); do [ -p ${p} ] && break; sleep 0.5; done`,
      `[ -p ${p} ] || exit 1`,
      `(printf '%s\\n' '${escaped}' > ${p}) &`,
      `wpid=$!\nfor i in $(seq 1 20); do kill -0 $wpid 2>/dev/null || exit 0; sleep 0.5; done`,
      `kill $wpid 2>/dev/null; exit 1`,
    ].join("\n"),
    { shell: "/bin/bash", timeout: 45000, stdio: "ignore" },
  );
  clog("tmux:sendToPipe", `pipe message sent successfully`);
}

export function sendKeysToPane(paneId: string, message: string): void {
  const sanitized = message.replace(/[\r\n]+/g, " ");
  clog("tmux:sendKeysToPane", `pane=${paneId} message=${sanitized.slice(0, 200)}`);

  const bufName = `cond-${process.pid}-${Date.now()}`;
  const tmpPath = path.join("/tmp", `${bufName}.txt`);
  fs.writeFileSync(tmpPath, sanitized);
  try {
    exec(`tmux load-buffer -b ${bufName} ${JSON.stringify(tmpPath)}`);
    exec(`tmux paste-buffer -t ${paneId} -b ${bufName} -dr`);
    // Ink's React state batching needs time to commit the pasted text
    // before Enter fires — without this gap, Enter can submit empty input.
    // The PTY wrapper's send_line uses the same pattern (ENTER_DELAY = 0.05s).
    execSync("sleep 0.15", { stdio: "ignore" });
    exec(`tmux send-keys -t ${paneId} Enter`);
    clog("tmux:sendKeysToPane", `sent via tmux send-keys (buf=${bufName})`);
  } finally {
    try { fs.unlinkSync(tmpPath); } catch { /* cleanup best-effort */ }
  }
}

// ═══════════════════════════════════════════════════════════════════
// PANE TARGET HELPERS
// ═══════════════════════════════════════════════════════════════════

export function getMetaPaneTarget(projectDir: string): string {
  return `${getTmuxSession(projectDir)}:main.0`;
}

// ═══════════════════════════════════════════════════════════════════
// STATUS BAR & KEYBINDINGS
// ═══════════════════════════════════════════════════════════════════

export function configureStatusBar(session: string, projectDir: string): void {
  const scriptPath = path.join(CONDUCTOR_DIST_DIR, "scripts", "tmux-status.sh");
  const startEpoch = Math.floor(Date.now() / 1000);
  const escapedProjectDir = projectDir.replace(/'/g, "'\\''");

  clog("tmux:configureStatusBar", `session=${session} script=${scriptPath}`);

  execQuiet(`tmux set-option -t ${session} status on`);
  execQuiet(`tmux set-option -t ${session} status-interval 10`);
  execQuiet(`tmux set-option -t ${session} status-style "bg=green,fg=white,bold"`);
  execQuiet(`tmux set-option -t ${session} status-left " CONDUCTOR "`);
  execQuiet(`tmux set-option -t ${session} status-left-length 15`);
  execQuiet(`tmux set-option -t ${session} status-left-style "bg=green,fg=white,bold"`);

  const statusCmd = `#(bash '${scriptPath}' '${escapedProjectDir}' ${startEpoch})`;
  execQuiet(`tmux set-option -t ${session} status-right "${statusCmd} "`);
  execQuiet(`tmux set-option -t ${session} status-right-length 80`);
  execQuiet(`tmux set-option -t ${session} status-right-style "bg=green,fg=white"`);
  execQuiet(`tmux set-option -t ${session} window-status-style "bg=green,fg=white"`);
  execQuiet(`tmux set-option -t ${session} window-status-current-style "bg=green,fg=white,bold"`);

  clog("tmux:configureStatusBar", `status bar configured with 10s refresh`);
}

export function configureKeybindings(session: string, projectDir: string): void {
  clog("tmux:configureKeybindings", `session=${session}`);

  const escapedProjectDir = projectDir.replace(/"/g, '\\"');
  const mainJs = path.join(CONDUCTOR_DIST_DIR, "main.js");
  const conductorCmd = `node ${mainJs}`;

  // Alt+m → Main menu (unified access to all features)
  // Uses display-popup for interactive menu with arrow key navigation
  // Height 15: title + instructions + 10 menu items + 1 buffer
  //
  // NOTE: tmux keybindings are GLOBAL (not per-session). This binding works even
  // when the user is attached to the outer cv3-* wrapper session on the Pi,
  // because bind-key -n M-m sets it in the root key table for ALL sessions.
  //
  // The display-popup targets the CURRENT client's session. When triggered from
  // the outer cv3-* session, the popup appears there — the cd + conductor-v3 menu
  // command runs independently of which session the user is attached to.
  execQuiet(`tmux bind-key -n M-m display-popup -E -w 60 -h 15 "cd '${escapedProjectDir}' && ${conductorCmd} menu 2>&1 | tee /tmp/conductor-menu-out.txt; pane=\\$(grep SELECT_PANE /tmp/conductor-menu-out.txt 2>/dev/null | cut -d: -f2); [ -n \\"\\$pane\\" ] && tmux select-pane -t \\"\\$pane\\""`);

  clog("tmux:configureKeybindings", `keybindings configured: Alt+m=menu`);
}

// Legacy export for backward compatibility
export function setLayoutMainVertical(session: string, windowName: string): void {
  clog("tmux:setLayoutMainVertical", `(deprecated) session=${session} window=${windowName}`);
  // No-op - layout is now managed dynamically
}
