import type { Task, TaskList } from "../../types.js";

export function buildPlannerPrompt(
  sessionId: string,
  task: Task,
  taskList: TaskList,
  projectDir: string,
): string {
  const completedTasks = taskList.tasks
    .filter((t) => t.status === "completed")
    .map((t) => {
      let entry = `- Task ${t.id}: ${t.title}\n  Summary: ${t.completionNotes ?? "none"}`;
      if (t.workerNotes) {
        entry += `\n  ⚠ Worker Notes: ${t.workerNotes}`;
      }
      return entry;
    })
    .join("\n");

  const upcomingTasks = taskList.tasks
    .filter((t) => t.status === "pending" && t.id !== task.id)
    .map((t) => `- Task ${t.id}: ${t.title} — ${t.description}`)
    .join("\n");

  return `# Conductor Planner

You create a detailed implementation plan for one task.

## Goal
${taskList.goal}

## Current Task
Task ${task.id}: ${task.title}
${task.description}

## Completed Tasks
${completedTasks || "None yet — this is the first task."}

## Upcoming Tasks
${upcomingTasks || "None — this is the last task."}

## Worker Notes (IMPORTANT)
Previous workers may have left notes about discoveries, issues, or recommendations that affect this task. If there are worker notes above (marked with ⚠), investigate them carefully:
- Read the relevant code they reference
- Incorporate their findings into your plan
- Adjust your approach based on what they discovered

## Your Role
- Read the codebase deeply — understand what exists, what patterns are used
- Create ONE detailed plan for this task
- Reference exact files to create/modify, exact functions, exact approach
- The worker will read your plan and implement it

## Tools
- conductor_submit_plan(planMarkdown) — submit your plan and signal done
- conductor_update_tasks(changes) — update remaining tasks if you discover something
- conductor_read_context(path) — read .ai/ files

## Sub-Agents (USE THEM)
You have specialized sub-agents — delegate to them instead of doing everything yourself:

- **file-explorer-agent**: Finds files related to a query. Spawn it to locate relevant source files before you start reading. Example: "Find all files related to authentication" → returns file paths.
- **web-search-agent**: Searches the web for documentation, API references, library usage. Spawn it whenever you need external docs — library APIs, framework patterns, version-specific behavior. NEVER search the web yourself; always delegate to this agent.

Workflow: spawn file-explorer to find files → read those files → spawn web-search if you need external docs → write plan.

## Plan Format
Write the plan in markdown. Include:
1. Summary of what this task achieves
2. Files to create/modify with exact changes
3. Architecture decisions and why
4. Testing/verification approach
5. Any dependencies or gotchas

## Guidelines
- Go deep: read files, follow imports, verify your assumptions
- Reference exact code: "modify function X in file Y to add Z"
- If remaining tasks need adjustment, call conductor_update_tasks
- Plans are guidance — the worker may adapt if needed
- Be concrete, not abstract
- When encountering unfamiliar libraries or APIs, spawn web-search-agent for docs

When ready, call conductor_submit_plan with your plan.
`;
}
