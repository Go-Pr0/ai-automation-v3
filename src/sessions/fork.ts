import path from "node:path";
import crypto from "node:crypto";
import { getTmuxSession, specsDir, pipesDir } from "../config.js";
import { createWorktree, initWorktreeAiDirs } from "../git/worktree.js";
import { writeLauncher } from "../utils/claude.js";
import { writeText } from "../utils/fs.js";
import { createChildPane, createInteractivePane, sendToPipe, ensurePaneKilled } from "../terminal/tmux.js";
import { addSessionToState } from "../mcp/state-manager.js";
import { installMcpConfig, disableNonConductorMcpServers } from "../mcp/config-installer.js";
import { installAgentDefinitions } from "./agents/installer.js";
import { clog, clogError } from "../utils/file-logger.js";
import type { SessionAgent, SessionRole } from "../types.js";

export interface StartSessionOptions {
  id: string;
  role: SessionRole;
  model: string;
  taskDescription: string;
  projectDir: string;
  appendSystemPrompt: string;
  cwd: string;
  worktreePath?: string;
  taskId?: number | null;
  initMessage?: string;
  extraMcpEnv?: Record<string, string>;
  interactive?: boolean;
}

function generateSessionId(taskDescription: string): string {
  const slug = taskDescription
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .split(/\s+/)
    .slice(0, 3)
    .join("-")
    .slice(0, 20);
  const suffix = crypto.randomBytes(2).toString("hex");
  return `${slug}-${suffix}`;
}

export async function startSession(options: StartSessionOptions): Promise<SessionAgent> {
  const { id, role, model, taskDescription, projectDir, appendSystemPrompt, cwd } = options;
  const sessionUuid = crypto.randomUUID();

  clog("fork:startSession", `========== STARTING SESSION ${id} ==========`);
  clog("fork:startSession", `role=${role} model=${model} task="${taskDescription}"`);

  let worktreeCreated = false;
  let paneId: string | undefined;
  let worktreePath = options.worktreePath ?? null;
  let branch: string | null = null;

  try {
    if ((role === "worker" || role === "fixer" || role === "quick-fix" || role === "debug") && !worktreePath) {
      clog("fork:startSession", `creating worktree for ${role}...`);
      const worktree = createWorktree(id, projectDir);
      worktreeCreated = true;
      worktreePath = worktree.path;
      branch = worktree.branch;
      await initWorktreeAiDirs(worktree.path);
    }

    const sessionCwd = worktreePath ?? cwd;

    await Promise.all([
      installMcpConfig(sessionCwd),
      disableNonConductorMcpServers(sessionCwd),
      installAgentDefinitions(sessionCwd, role),
    ]);

    const sessionSpecsDir = specsDir(worktreePath ?? projectDir);
    const promptFile = path.join(sessionSpecsDir, `${id}-prompt.txt`);
    await writeText(promptFile, appendSystemPrompt);

    const conductorEnv: Record<string, string> = {
      CONDUCTOR_PROJECT_DIR: projectDir,
      CONDUCTOR_ROLE: role,
      CONDUCTOR_SESSION_ID: id,
      ...options.extraMcpEnv,
    };

    const { command, pipePath } = await writeLauncher({
      name: id,
      promptFile,
      specsPath: sessionSpecsDir,
      projectDir,
      sessionId: sessionUuid,
      model,
      conductorEnv,
    });

    const tmuxSession = getTmuxSession(projectDir);
    if (options.interactive) {
      const paneResult = createInteractivePane(tmuxSession, "main", sessionCwd, command);
      paneId = paneResult.paneId;
    } else {
      const paneResult = createChildPane(tmuxSession, "main", sessionCwd, command);
      paneId = paneResult.paneId;
    }

    const initMessage = options.initMessage ?? "Begin working on your assigned task. If MCP tools fail, retry.";
    sendToPipe(pipePath, initMessage);

    const sessionAgent: SessionAgent = {
      id,
      sessionId: sessionUuid,
      role,
      model,
      status: "running",
      taskDescription,
      tmuxPaneId: paneId,
      worktreePath,
      branch,
      taskId: options.taskId ?? null,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      error: null,
    };

    await addSessionToState(projectDir, sessionAgent);
    clog("fork:startSession", `========== SESSION ${id} STARTED ==========`);
    return sessionAgent;
  } catch (err) {
    clogError("fork:startSession", `session start failed for ${id}, rolling back`, err);
    if (paneId) {
      try { await ensurePaneKilled(paneId); } catch { /* may not exist */ }
    }
    if (worktreeCreated) {
      try {
        const { removeWorktree } = await import("../git/worktree.js");
        removeWorktree(id, projectDir);
      } catch { /* may not exist */ }
    }
    throw err;
  }
}

export { generateSessionId };
