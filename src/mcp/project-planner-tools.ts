import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { updateSessionInState } from "./state-manager.js";
import { completeSession } from "../sessions/completion.js";
import { textResult, errorResult, notifyMeta } from "./shared.js";
import { mcpLog } from "./logger.js";
import { aiDir } from "../config.js";
import { readJson, writeJson, exists } from "../utils/fs.js";
import path from "node:path";
import type { TaskList } from "../types.js";

export function registerProjectPlannerTools(server: McpServer, projectDir: string, sessionId: string): void {

  server.tool(
    "conductor_submit",
    "Signal that the task list (.ai/tasks.json) is finalized and ready. Validates the file and notifies the system. ONLY call after the user approves.",
    {},
    async () => {
      const tasksPath = path.join(aiDir(projectDir), "tasks.json");

      if (!(await exists(tasksPath))) {
        return errorResult("No .ai/tasks.json found. Write the file first, then call this tool.");
      }

      let raw: Record<string, unknown>;
      try {
        raw = await readJson<Record<string, unknown>>(tasksPath);
      } catch (err) {
        return errorResult(`Failed to parse tasks.json: ${err instanceof Error ? err.message : String(err)}`);
      }

      if (!raw.goal || typeof raw.goal !== "string" || raw.goal.length < 50) {
        return errorResult("tasks.json 'goal' must be a detailed string (at least 50 characters). The goal should be the exhaustive project spec.");
      }

      if (!Array.isArray(raw.tasks) || raw.tasks.length === 0) {
        return errorResult("tasks.json must have a non-empty 'tasks' array.");
      }

      for (const t of raw.tasks as Record<string, unknown>[]) {
        if (typeof t.id !== "number" || !t.title || typeof t.title !== "string") {
          return errorResult(`Each task must have a numeric 'id' and string 'title'. Got: ${JSON.stringify(t)}`);
        }
      }

      const now = new Date().toISOString();
      const normalized: TaskList = {
        goal: raw.goal as string,
        tasks: (raw.tasks as Record<string, unknown>[]).map((t) => ({
          id: t.id as number,
          title: (t.title as string) ?? "Untitled",
          description: (t.description as string) ?? "",
          status: (t.status as "pending") ?? "pending",
          completionNotes: (t.completionNotes as string | null) ?? null,
          planPath: (t.planPath as string | null) ?? null,
          workerNotes: (t.workerNotes as string | null) ?? null,
        })),
        createdAt: (raw.createdAt as string) ?? now,
        updatedAt: now,
      };

      await writeJson(tasksPath, normalized);

      await updateSessionInState(projectDir, sessionId, {
        status: "done",
        finishedAt: now,
      });

      notifyMeta(projectDir, `[Project Planner] Task list finalized with ${normalized.tasks.length} tasks. Call conductor_get_tasks() to review and start.`);
      mcpLog(`Project planner submitted task list: ${normalized.tasks.length} tasks, goal length: ${normalized.goal.length}`);

      // Delayed cleanup: allow MCP response to flush before killing our own pane
      setTimeout(() => {
        completeSession(sessionId, projectDir).catch((err) => {
          mcpLog(`[project-planner] cleanup error: ${err}`);
        });
      }, 3000);

      return textResult(`Task list submitted (${normalized.tasks.length} tasks). The system will take over from here.`);
    },
  );
}
