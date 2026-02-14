import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { updateSessionInState } from "./state-manager.js";
import { applyTaskChanges, type TaskChange } from "../tasks/manager.js";
import { progressAfterPlanSubmitted } from "../sessions/loop.js";
import { textResult, errorResult, normalizeAiPath } from "./shared.js";
import { mcpLog } from "./logger.js";
import { readText, exists } from "../utils/fs.js";

export function registerPlannerTools(server: McpServer, projectDir: string, sessionId: string): void {

  server.tool(
    "conductor_submit_plan",
    "Submit your detailed implementation plan. This triggers the worker to start. REQUIRED — call this when your plan is ready.",
    { planMarkdown: z.string().describe("The full plan in markdown format") },
    async ({ planMarkdown }) => {
      await progressAfterPlanSubmitted(sessionId, planMarkdown, projectDir);
      mcpLog(`Planner ${sessionId} submitted plan`);
      return textResult("Plan submitted. Worker will be spawned. You're done.");
    },
  );

  server.tool(
    "conductor_update_tasks",
    "Update remaining tasks in the task list (add, modify, remove, reorder).",
    {
      changes: z.array(z.object({
        action: z.enum(["add", "modify", "remove", "reorder"]).describe("Type of change"),
        taskId: z.number().optional().describe("Task ID (for modify/remove/reorder)"),
        title: z.string().optional().describe("New title (for add/modify)"),
        description: z.string().optional().describe("New description (for add/modify)"),
        afterTaskId: z.number().optional().describe("Insert after this task (for add/reorder)"),
      })).describe("List of changes to apply"),
    },
    async ({ changes }) => {
      const updated = await applyTaskChanges(projectDir, changes as TaskChange[]);
      return textResult(`Task list updated. Now ${updated.tasks.length} tasks.`);
    },
  );

  server.tool(
    "conductor_read_context",
    "Read a file from the .ai/ directory.",
    { path: z.string().describe("Path to read (e.g. .ai/plans/task-1-plan.md)") },
    async ({ path: filePath }) => {
      const normalized = normalizeAiPath(filePath, projectDir);
      if ("error" in normalized) return errorResult(normalized.error);
      if (!(await exists(normalized.resolved))) return errorResult(`File not found: ${filePath}`);
      const content = await readText(normalized.resolved);
      return textResult(content);
    },
  );
}
