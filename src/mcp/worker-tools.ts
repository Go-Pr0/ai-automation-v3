import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { mergePromptPath } from "../config.js";
import { getState, updateSessionInState } from "./state-manager.js";
import { writeText, readText, exists } from "../utils/fs.js";
import { commitWorktree, mergeWorktree } from "../git/operations.js";
import { findVerifyFixLoopByFixer } from "./state-manager.js";
import { progressAfterFixerMerged } from "../sessions/verify-fix-loop.js";
import { progressAfterWorkerDone } from "../sessions/loop.js";
import { acquireMergeLock, releaseMergeLock } from "../git/merge-lock.js";
import { archiveSession } from "../merger/merge.js";
import { buildMergerTaskPrompt } from "../merger/prompt.js";
import { textResult, errorResult, notifyMeta, normalizeAiPath } from "./shared.js";
import { mcpLog } from "./logger.js";

async function handleSuccessfulMerge(
  sessionId: string,
  projectDir: string,
  completionSummary: string,
  mergeSha?: string,
  workerNotes?: string,
): Promise<{ content: { type: "text"; text: string }[] }> {
  await updateSessionInState(projectDir, sessionId, {
    status: "merged",
    finishedAt: new Date().toISOString(),
  });

  releaseMergeLock(projectDir);

  // Get session data BEFORE archiving (archive sets status to "history")
  const state = await getState(projectDir);
  const session = state.sessions.find((s) => s.id === sessionId);

  // Run progression logic BEFORE killing our own pane
  let result: { content: { type: "text"; text: string }[] };

  if (session?.role === "fixer") {
    const stateForLoop = await getState(projectDir);
    const loop = findVerifyFixLoopByFixer(stateForLoop, sessionId);
    if (loop) {
      mcpLog(`[mcp] Fixer ${sessionId} is in verify-fix loop ${loop.id}, progressing loop`);
      await progressAfterFixerMerged(sessionId, mergeSha ?? "", completionSummary || "Fix applied", projectDir);
      result = textResult({ done: true, merged: true, archived: true, sessionId, loopProgressed: true });
    } else {
      const taskDesc = session?.taskDescription ?? "completed task";
      notifyMeta(projectDir, `Session ${sessionId} completed, merged: ${taskDesc}`);
      result = textResult({ done: true, merged: true, archived: true, sessionId });
    }
  } else if (session?.role === "worker") {
    await progressAfterWorkerDone(sessionId, completionSummary, mergeSha ?? "", projectDir, workerNotes);
    result = textResult({ done: true, merged: true, archived: true, sessionId });
  } else {
    const taskDesc = session?.taskDescription ?? "completed task";
    notifyMeta(projectDir, `Session ${sessionId} completed, merged: ${taskDesc}`);
    result = textResult({ done: true, merged: true, archived: true, sessionId });
  }

  mcpLog(`[mcp] Session ${sessionId} merged, scheduling delayed cleanup`);

  // Delayed cleanup: allow MCP response to flush before killing our own pane.
  // archiveSession → completeSession → ensurePaneKilled kills this process tree,
  // so it MUST happen after the response is sent.
  setTimeout(() => {
    archiveSession(sessionId, projectDir).catch((err) => {
      mcpLog(`[mcp] Delayed archive error for ${sessionId}: ${err}`);
    });
  }, 5000);

  return result;
}

async function handleMergeConflict(
  sessionId: string,
  projectDir: string,
  conflicts: string[],
): Promise<{ content: { type: "text"; text: string }[] }> {
  releaseMergeLock(projectDir);
  await updateSessionInState(projectDir, sessionId, { status: "done" });

  const state = await getState(projectDir);
  const session = state.sessions.find((s) => s.id === sessionId);

  const mergePrompt = buildMergerTaskPrompt(sessionId, conflicts, null);
  await writeText(mergePromptPath(sessionId, projectDir), mergePrompt);

  const taskDesc = session?.taskDescription ?? "unknown task";
  notifyMeta(projectDir, `Session ${sessionId} merge has conflicts: ${conflicts.join(", ")}. Task: ${taskDesc}. Resolve manually.`);

  return textResult({ done: true, merged: false, conflicts, sessionId });
}

export function registerWorkerTools(server: McpServer, projectDir: string, sessionId: string): void {

  server.tool(
    "conductor_signal_done",
    "Signal task complete. Commits worktree, merges to main, records completion. REQUIRED when done.",
    {
      summary: z.string().describe("What you implemented, key decisions, any deviations from the plan. This becomes context for future tasks."),
      workerNotes: z.string().optional().describe("Observations for FUTURE tasks: discoveries, recommendations, issues that affect remaining work. The next planner will investigate these."),
    },
    async ({ summary, workerNotes }) => {
      try {
        await updateSessionInState(projectDir, sessionId, { status: "done" });

        const state = await getState(projectDir);
        const session = state.sessions.find((s) => s.id === sessionId);
        const taskDesc = session?.taskDescription ?? "completed task";

        commitWorktree(sessionId, `Conductor: ${taskDesc}`, projectDir);

        await acquireMergeLock(projectDir);
        try {
          const mergeResult = mergeWorktree(sessionId, projectDir);

          if (mergeResult.success) {
            return await handleSuccessfulMerge(sessionId, projectDir, summary, mergeResult.mergeSha, workerNotes);
          }

          return await handleMergeConflict(sessionId, projectDir, mergeResult.conflicts);
        } catch (mergeErr) {
          releaseMergeLock(projectDir);
          throw mergeErr;
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        mcpLog(`[mcp] Error signaling done: ${message}`);
        return errorResult(`Failed to signal done: ${message}`);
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
    "Ask the orchestrator a question. The meta agent will see your question.",
    { question: z.string().describe("Your question") },
    async ({ question }) => {
      notifyMeta(projectDir, `[Question from ${sessionId}] ${question}`);
      return textResult("Question sent to orchestrator. Continue working — you'll get a response if needed.");
    },
  );
}
