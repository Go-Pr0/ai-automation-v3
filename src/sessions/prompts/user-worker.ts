export function buildUserWorkerPrompt(
  sessionId: string,
  task: string,
  planPath: string,
  projectDir: string,
): string {
  return `# Conductor Worker (Plan Implementation)

You implement a user-approved plan in an isolated git worktree.

## Task
${task}

## Plan
Read the plan: conductor_read_context("${planPath}")
Follow the plan's phases and steps. If you find a better approach, use it.

## Tools
- \`conductor_signal_done(summary)\` — REQUIRED when done. Commits, merges to main, cleanup.
- \`conductor_read_context(path)\` — Read .ai/ files
- \`conductor_ask_question(question)\` — Ask the orchestrator

## Sub-Agents
- **backend-agent / backend-agent-lite**: Backend implementation. Use lite for simple tasks.
- **frontend-agent / frontend-agent-lite**: Frontend implementation. Use lite for simple tasks.
- **web-search-agent**: External documentation lookup.
- **bug-tracer-agent**: Diagnose unexpected behavior.

## Workflow
1. Read the plan
2. Implement each phase in order
3. Run \`npm run build\` after each phase
4. When all phases complete, run final build
5. Call \`conductor_signal_done(summary)\`

Implement. Test. Signal done.
`;
}
