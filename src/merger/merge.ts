import fs from "node:fs/promises";
import { commitWorktree, mergeWorktree, completeMergeCommit, abortMerge } from "../git/operations.js";
import { acquireMergeLock, releaseMergeLock } from "../git/merge-lock.js";
import { getState, updateSessionInState } from "../mcp/state-manager.js";
import { buildMergerTaskPrompt } from "./prompt.js";
import { mergePromptPath } from "../config.js";
import { completeSession } from "../sessions/completion.js";
import { exists } from "../utils/fs.js";
import { clog, clogError } from "../utils/file-logger.js";

export async function mergeSession(
  sessionId: string,
  projectDir: string,
): Promise<{ success: boolean; conflicts: string[]; mergePrompt?: string; mergeSha?: string }> {
  clog("merge:mergeSession", `starting merge for session=${sessionId}`);
  const state = await getState(projectDir);
  const session = state.sessions.find((s) => s.id === sessionId);

  if (!session) {
    throw new Error(`Session ${sessionId} not found`);
  }

  if (session.status !== "done") {
    throw new Error(`Session ${sessionId} status is "${session.status}", expected "done"`);
  }

  await updateSessionInState(projectDir, sessionId, { status: "merging" });

  clog("merge:mergeSession", `committing worktree for session=${sessionId}`);
  commitWorktree(sessionId, `Session: ${session.taskDescription}`, projectDir);

  clog("merge:mergeSession", `acquiring merge lock...`);
  await acquireMergeLock(projectDir);
  try {
    clog("merge:mergeSession", `merging worktree...`);
    const result = mergeWorktree(sessionId, projectDir);

    if (result.success) {
      clog("merge:mergeSession", `merge SUCCESS for session=${sessionId}`);
      await updateSessionInState(projectDir, sessionId, {
        status: "merged",
        finishedAt: new Date().toISOString(),
      });

      releaseMergeLock(projectDir);
      return { success: true, conflicts: [], mergeSha: result.mergeSha };
    }

    releaseMergeLock(projectDir);
    clog("merge:mergeSession", `merge CONFLICTS for session=${sessionId}: ${result.conflicts.join(", ")}`);

    const mergePrompt = buildMergerTaskPrompt(sessionId, result.conflicts, null);

    return { success: false, conflicts: result.conflicts, mergePrompt };
  } catch (err) {
    clogError("merge:mergeSession", `merge error for session=${sessionId}`, err);
    releaseMergeLock(projectDir);
    throw err;
  }
}

export async function completeMerge(
  sessionId: string,
  projectDir: string,
): Promise<{ success: boolean }> {
  clog("merge:completeMerge", `completing merge for session=${sessionId}`);
  await acquireMergeLock(projectDir);
  try {
    completeMergeCommit(projectDir);

    await updateSessionInState(projectDir, sessionId, {
      status: "merged",
      finishedAt: new Date().toISOString(),
    });

    releaseMergeLock(projectDir);
  } catch (err) {
    releaseMergeLock(projectDir);
    throw err;
  }

  await archiveSession(sessionId, projectDir);

  return { success: true };
}

export async function archiveSession(
  sessionId: string,
  projectDir: string,
): Promise<void> {
  clog("merge:archiveSession", `archiving session=${sessionId}`);

  await fs.unlink(mergePromptPath(sessionId, projectDir)).catch(() => {});

  await completeSession(sessionId, projectDir);
}

export async function cancelMerge(
  sessionId: string,
  projectDir: string,
): Promise<{ success: boolean }> {
  clog("merge:cancelMerge", `aborting merge for session=${sessionId}`);
  abortMerge(projectDir);

  await updateSessionInState(projectDir, sessionId, { status: "done" });

  try {
    const promptPath = mergePromptPath(sessionId, projectDir);
    if (await exists(promptPath)) {
      await fs.unlink(promptPath);
    }
  } catch {
    // File may not exist if there was no conflict
  }

  return { success: true };
}

export function isSessionResolved(status: string): boolean {
  return status === "merged" || status === "history" || status === "failed";
}

export function isSessionFailed(status: string): boolean {
  return status === "failed";
}
