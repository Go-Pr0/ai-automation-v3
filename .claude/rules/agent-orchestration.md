CONDUCTOR ORCHESTRATION RULES:

FORK-BASED ARCHITECTURE:
- Sessions inherit context from parent sessions via `--resume <sessionId> --fork-session`
- Research agent reads codebase → becomes a fork point
- Planners, workers, verifiers, fixers all fork from research → inherit context
- Meta orchestrates the lifecycle via MCP tools

RESEARCH PIPELINE (PREFERRED):
- Use `conductor_start_research_pipeline(task, size, megaTaskNumber)` for automated research→planning
- Pipeline handles: research → fork planners → (master planner if large) → final plan
- Meta receives ONE system-generated notification: `[Pipeline MT-N] Complete — plan at <path>`
- On failure: `[Pipeline MT-N] FAILED: <reason>`
- No child agent tokens are spent on progress updates — the system generates all pipeline notifications
- No manual intervention needed during the pipeline

VERIFY-FIX LOOP (PREFERRED):
- Use `conductor_start_verify_fix_loop(forkPointAgentId, planPaths, megaTaskNumber)` after last subtask merges
- Loop handles: verify → (fix → re-verify) × up to 3 iterations → success or escalation
- Meta receives ONE notification when done:
  - `[VF-Loop MT-N] SUCCESS — verified clean after N fix iterations`
  - `[VF-Loop MT-N] ESCALATED — N fix attempts failed. All fixer merges reverted.`
- On escalation: all fixer merge commits are `git revert`ed, codebase returns to pre-fix state
- Escalation report written to `.ai/issues/mega-task-N-escalation.md`
- No manual intervention needed during the loop

VERIFY SUBTASKS:
- Subtasks with `verify: true` are verification checkpoints WITHIN a mega-task
- Use `conductor_start_verify_subtask(forkPointAgentId, planPaths, megaTaskNumber, subtaskNumber)`
- Verifies all work from subtasks completed BEFORE this subtask (subtasks < subtaskNumber)
- Same verify→fix loop mechanics as end-of-mega-task verification
- Auto-marks the verify subtask as "completed" when verification passes
- Notification: `[VF-Loop MT-N Sub-S] SUCCESS — verified clean`
- In roadmap/plan: mark with `[verify]` flag, e.g., `1.4. Integration Check [deps: all above] [verify]`
- Project planner creates these; Meta checks `subtask.verify` to decide which tool to call

MANUAL OVERRIDE:
- `conductor_start_research` → manual research start (no auto-progression)
- `conductor_fork_planners` → manual planner fork
- `conductor_fork_master_planner` → manual master planner fork
- Use these only when pipeline needs intervention or custom flow

PARALLELIZATION (CRITICAL):
- PARALLEL ONLY when:
  - Tasks touch completely different files
  - No shared imports or types
  - No API contract dependencies
  - Zero possibility of merge conflicts

- SEQUENTIAL REQUIRED when:
  - Task B uses code from Task A
  - Task B must follow patterns established in Task A
  - Task B imports files Task A modified
  - Tasks share any files or types
  - Any dependency exists

ROADMAP DEPENDENCIES:
- Mega-tasks are ordered via roadmap with explicit dependency numbers
- Each mega-task has optional subtasks with their own dependencies
- Subtasks within a mega-task can run in parallel if no dependency conflicts
- Use `conductor_advance_roadmap` to progress through tasks

SUBTASK CONTEXT FILES:
- Each subtask can have an optional `contextPath` pointing to a file in `.ai/subtask-context/`
- Context files contain detailed specs, requirements, examples — anything the title/description can't fit
- Keep subtask titles SHORT, put details in the context file
- Research agents receive ALL subtask context paths for the mega-task (understand full scope)
- Planners receive ALL subtask context paths (to inform their plans)
- Workers receive only THEIR subtask's contextPath (focused context)
- All agents read context files via `conductor_read_context(path)`
- Context files are cleaned up during mega-task cleanup (`conductor_cleanup_mega_task`)
- Pattern: `.ai/subtask-context/mega-task-{N}-subtask-{M}.md`

TASK DESCRIPTIONS:
- Make task descriptions specific and actionable
- Include: what to build, requirements, constraints, expected output
- For complex subtasks: put detailed specs in a context file, keep description short
- Don't include: file lists to read, grep patterns, report locations — agents discover these autonomously

SESSION AUTONOMY:
- Sessions are full Claude Code instances with sub-agent capabilities
- They research, plan, implement, and verify on their own
- Don't micromanage — give clear objectives and let them work
- Sessions ask questions via conductor_ask_question (NEVER AskUserQuestion)
- Meta answers questions or forwards to user as needed

VERIFICATION:
- Workers should verify their own work using verification sub-agents
- Two types of verification in the system:
  1. **Verify subtasks** (`verify: true`): Checkpoints WITHIN mega-task, verifies work up to that point
  2. **End-of-mega-task verification**: `conductor_start_verify_fix_loop` after ALL subtasks complete
- Both use the same verify→fix loop mechanics (max 3 fix iterations)
- Verifiers receive **implementation context**: all changed files, diffs, and summaries from completed subtasks
- Verifiers test WHOLE SYSTEMS, not just the diffs — check integration, dependencies, data flow
- On escalation: fixer merges are reverted, report generated, meta decides next steps

SESSION FAILURE HANDLING:
- Watchdog detects crashed sessions (pane dead but state says "running")
- Watchdog notifies meta with: session ID, role, task, mega-task number
- Meta decides: restart with `conductor_restart_session` or abandon with `conductor_cleanup_session`
- NO automatic restart — meta is in control

SESSION MANAGEMENT TOOLS (meta only):
- `conductor_restart_session(sessionId)` — Retry a failed session
- `conductor_cleanup_session(sessionId)` — Force cleanup a stuck session
- `conductor_get_session_health()` — See all session statuses
