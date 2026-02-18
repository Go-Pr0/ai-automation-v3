import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { getState, updateSessionInState } from "./state-manager.js";
import { readText, exists } from "../utils/fs.js";
import { commitWorktree, mergeWorktree } from "../git/operations.js";
import { acquireMergeLock, releaseMergeLock } from "../git/merge-lock.js";
import { archiveSession } from "../merger/merge.js";
import { textResult, errorResult, notifyMeta, normalizeAiPath } from "./shared.js";
import { mcpLog } from "./logger.js";

export function registerQuickFixTools(server: McpServer, projectDir: string, sessionId: string): void {

  server.tool(
    "conductor_quick_fix_done",
    "Commit and merge your changes to main. Call this when the user approves the fix.",
    {
      summary: z.string().describe("What you fixed and how."),
    },
    async ({ summary }) => {
      try {
        await updateSessionInState(projectDir, sessionId, { status: "done" });

        const state = await getState(projectDir);
        const session = state.sessions.find((s) => s.id === sessionId);
        const taskDesc = session?.taskDescription ?? "quick fix";

        commitWorktree(sessionId, `Quick fix: ${taskDesc}`, projectDir);

        await acquireMergeLock(projectDir);
        try {
          const mergeResult = mergeWorktree(sessionId, projectDir);

          if (mergeResult.success) {
            await updateSessionInState(projectDir, sessionId, {
              status: "merged",
              finishedAt: new Date().toISOString(),
            });
            releaseMergeLock(projectDir);

            notifyMeta(projectDir, `[Quick Fix] Merged: ${summary}`);

            setTimeout(() => {
              archiveSession(sessionId, projectDir).catch((err) => {
                mcpLog(`[mcp] Delayed archive error for ${sessionId}: ${err}`);
              });
            }, 5000);

            return textResult({ done: true, merged: true, sessionId });
          }

          releaseMergeLock(projectDir);
          return errorResult(`Merge conflicts: ${mergeResult.conflicts.join(", ")}. Ask the user what to do.`);
        } catch (mergeErr) {
          releaseMergeLock(projectDir);
          throw mergeErr;
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        mcpLog(`[mcp] Error in quick_fix_done: ${message}`);
        return errorResult(`Failed: ${message}`);
      }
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

  server.tool(
    "conductor_ask_question",
    "Ask the orchestrator a question.",
    { question: z.string().describe("Your question") },
    async ({ question }) => {
      notifyMeta(projectDir, `[Question from quick-fix ${sessionId}] ${question}`);
      return textResult("Question sent. Continue working.");
    },
  );
}
