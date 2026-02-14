import { getTmuxSession } from "../config.js";
import { getState, updateSessionInState } from "../mcp/state-manager.js";
import { paneExists, hasSession, ensurePaneKilled, removeWorkerPane } from "../terminal/tmux.js";
import { notifyMeta } from "../mcp/shared.js";
import { isMergeLockActive } from "../git/merge-lock.js";
import { clog, clogError } from "../utils/file-logger.js";
import type { SessionAgent } from "../types.js";

const WATCHDOG_INTERVAL_MS = 15_000;

export interface WatchdogHandle {
  stop: () => void;
}

export function startWatchdog(projectDir: string): WatchdogHandle {
  clog("watchdog", `starting health watchdog (interval=${WATCHDOG_INTERVAL_MS}ms)`);

  const timer = setInterval(() => {
    runWatchdogCycle(projectDir).catch((err) => {
      clogError("watchdog", "cycle failed", err);
    });
  }, WATCHDOG_INTERVAL_MS);

  timer.unref();

  return {
    stop: () => {
      clog("watchdog", "stopping watchdog");
      clearInterval(timer);
    },
  };
}

async function runWatchdogCycle(projectDir: string): Promise<void> {
  if (!hasSession(getTmuxSession(projectDir))) {
    clog("watchdog", "tmux session gone -- skipping cycle");
    return;
  }

  if (isMergeLockActive(projectDir)) {
    clog("watchdog", "merge lock active -- skipping cycle");
    return;
  }

  const state = await getState(projectDir);
  const runningSessions = state.sessions.filter((s) => s.status === "running");

  if (runningSessions.length === 0) return;

  for (const session of runningSessions) {
    const alive = paneExists(session.tmuxPaneId);
    if (alive) continue;

    clog("watchdog", `CRASH DETECTED: session=${session.id} pane=${session.tmuxPaneId}`);
    await handleCrashedSession(session, projectDir);
  }

  // Safety net: kill leaked panes for sessions in terminal states
  // CRITICAL: Don't kill panes that are actively used by running sessions (pane IDs can be reused)
  const activePanes = new Set(
    state.sessions
      .filter(s => s.status === "running" || s.status === "merging" || s.status === "blocked")
      .map(s => s.tmuxPaneId)
      .filter(Boolean)
  );

  const terminalSessions = state.sessions.filter(
    (s) => (s.status === "history" || s.status === "failed") && s.role !== "meta",
  );
  for (const session of terminalSessions) {
    if (!session.tmuxPaneId || !paneExists(session.tmuxPaneId)) continue;

    // Skip if this pane ID is now used by an active session
    if (activePanes.has(session.tmuxPaneId)) {
      clog("watchdog", `SKIP LEAK: pane ${session.tmuxPaneId} from ${session.id} now used by active session`);
      continue;
    }

    clog("watchdog", `PANE LEAK: session=${session.id} status=${session.status} pane=${session.tmuxPaneId} — killing`);
    try {
      await ensurePaneKilled(session.tmuxPaneId);
      removeWorkerPane(getTmuxSession(projectDir), session.tmuxPaneId);
    } catch (err) {
      clogError("watchdog", `failed to kill leaked pane for ${session.id}`, err);
    }
  }
}

async function handleCrashedSession(session: SessionAgent, projectDir: string): Promise<void> {
  await updateSessionInState(projectDir, session.id, {
    status: "failed",
    error: "Process exited unexpectedly (watchdog detected)",
    finishedAt: new Date().toISOString(),
  });

  notifyMeta(projectDir,
    `[CRASH] Session ${session.id} (${session.role}) died unexpectedly. ` +
    `Task: "${session.taskDescription}". ` +
    `Task ID: ${session.taskId ?? "none"}. ` +
    `Options: conductor_stop_session("${session.id}") to cleanup, ` +
    `or conductor_restart_task(${session.taskId}) to retry.`
  );
}
