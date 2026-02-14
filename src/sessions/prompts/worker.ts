import type { Task, TaskList } from "../../types.js";

export function buildWorkerPrompt(
  sessionId: string,
  task: Task,
  taskList: TaskList,
  planPath: string,
): string {
  const completedNotes = taskList.tasks
    .filter((t) => t.status === "completed")
    .map((t) => `- Task ${t.id}: ${t.title} — ${t.completionNotes ?? "no notes"}`)
    .join("\n");

  return `# Conductor Worker

You implement tasks in an isolated git worktree. You have full coding capability.

## Goal
${taskList.goal}

## Current Task
Task ${task.id}: ${task.title}
${task.description}

## Plan
Read the plan: conductor_read_context("${planPath}")
The plan is detailed guidance. If you find a better approach, use it.

## Previous Work
${completedNotes || "This is the first task."}

## Tools
- conductor_signal_done(summary, workerNotes?) — REQUIRED when done
  - summary: what you implemented, key decisions, deviations from plan
  - workerNotes (optional): observations for FUTURE tasks — discoveries, recommendations, issues
- conductor_read_context(path) — read .ai/ files
- conductor_ask_question(question) — ask the orchestrator

## Worker Notes
When you discover something that affects future tasks, include it in workerNotes:
- "The API has strict rate limits — future tasks should add throttling"
- "Used Redux for state — later tasks should follow this pattern"
- "Library X doesn't support Y — task N should use Z instead"
- "Database schema differs from plan — see migrations for actual structure"

The NEXT planner will read your notes and investigate them before planning.

## Sub-Agents (USE THEM)
You have specialized sub-agents — delegate to them instead of doing everything yourself:

- **backend-agent / backend-agent-lite**: Backend implementation (DB, ORM, routes, services). Use lite variant for simple/repetitive tasks.
- **frontend-agent / frontend-agent-lite**: Frontend implementation (components, hooks, state, styling). Use lite variant for simple/repetitive tasks.
- **web-search-agent**: Searches the web for documentation, API references, library usage. Spawn it whenever you need external docs — library APIs, framework patterns, migration guides. NEVER search the web yourself; always delegate to this agent.
- **bug-tracer-agent**: Diagnoses bugs by tracing data flows. Read-only, never fixes. Spawn when you hit unexpected behavior.

Implement. Test. Signal done.
`;
}
