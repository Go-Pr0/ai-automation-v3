COMMIT MESSAGE FORMAT:
type: concise description

TYPES:
- feat: new feature
- fix: bug fix
- refactor: code restructuring (no behavior change)
- docs: documentation only
- test: adding/updating tests
- chore: maintenance (deps, config)
- perf: performance improvement

EXAMPLES:
feat: add DAG-based queue system
fix: exclude .mcp.json from worktree commits
refactor: extract dependency context gathering

BEFORE COMMIT:
- Build: npm run build
- No hardcoded secrets
- No console.log/print debug statements
- All changes related to commit message

BEFORE PR:
- Analyze full commit history with git diff main...HEAD
- Ensure all commits follow convention
- Write PR description with Summary and Test Plan

PR TEMPLATE:
## Summary
- [bullet points of changes]

## Test plan
- [how to verify changes work]

BRANCH NAMING:
- feature/description
- fix/description
- refactor/description
