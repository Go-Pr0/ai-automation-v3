import path from "node:path";
import fs from "node:fs/promises";
import { getState, updateSessionInState } from "../mcp/state-manager.js";
import { ensurePaneKilled, removeWorkerPane, removeInteractivePane, isInteractivePane } from "../terminal/tmux.js";
import { removeWorktree } from "../git/worktree.js";
import { restoreNonConductorMcpServers } from "../mcp/config-installer.js";
import { getTmuxSession, specsDir } from "../config.js";
import { clog, clogError } from "../utils/file-logger.js";

export async function completeSession(
  sessionId: string,
  projectDir: string,
): Promise<void> {
  clog("completion", `completing session=${sessionId}`);

  const state = await getState(projectDir);
  const session = state.sessions.find(s => s.id === sessionId);

  if (!session) {
    clog("completion", `session ${sessionId} not found, skipping`);
    return;
  }

  if (session.status === "history") {
    clog("completion", `session ${sessionId} already history, skipping`);
    return;
  }

  try {
    await ensurePaneKilled(session.tmuxPaneId);
  } catch (err) {
    clogError("completion", `failed to kill pane for ${sessionId}`, err);
  }

  // Remove from layout tracking so the pane slot is freed for reuse
  try {
    const tmuxSession = getTmuxSession(projectDir);
    if (isInteractivePane(tmuxSession, session.tmuxPaneId)) {
      removeInteractivePane(tmuxSession, session.tmuxPaneId);
    } else {
      removeWorkerPane(tmuxSession, session.tmuxPaneId);
    }
  } catch {
    // Layout state may not exist if session was created externally
  }

  if (session.worktreePath) {
    try {
      removeWorktree(session.id, projectDir);
    } catch {
      // Worktree might already be gone
    }
    try {
      await restoreNonConductorMcpServers(session.worktreePath);
    } catch {
      // Best effort
    }
  }

  const specsPath = specsDir(session.worktreePath ?? projectDir);
  const promptFile = path.join(specsPath, `${sessionId}-prompt.txt`);
  const launcherFile = path.join(specsPath, `${sessionId}-launcher.sh`);
  try { await fs.unlink(promptFile); } catch { /* File might not exist */ }
  try { await fs.unlink(launcherFile); } catch { /* File might not exist */ }

  await updateSessionInState(projectDir, sessionId, { status: "history" });

  clog("completion", `session ${sessionId} completed`);
}
