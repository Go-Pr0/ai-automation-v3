import path from "node:path";
import { spawn } from "node:child_process";
import { getTmuxSession, aiDir, specsDir, logsDir, plansDir, issuesDir } from "../config.js";
import { ensureDir, writeText } from "../utils/fs.js";
import { buildMetaPrompt } from "../sessions/prompts/meta.js";
import { ensureSession, createWindowWithCommand, sendToPipe, listAllPanes, configureStatusBar, configureKeybindings, setupLeftColumnLayout } from "../terminal/tmux.js";
import { writeLauncher, ensurePtyWrapper } from "../utils/claude.js";
import { getState, setState } from "../mcp/state-manager.js";
import { installMcpConfig, disableNonConductorMcpServers, restoreNonConductorMcpServers } from "../mcp/config-installer.js";
import { installAgentDefinitions } from "../sessions/agents/installer.js";
import { startWatchdog } from "../sessions/watchdog.js";
import { clog, clogError, initFileLogger } from "../utils/file-logger.js";
import { getModelForAgent, refreshSettingsCache } from "../config/settings.js";

export async function removeMcpConfig(projectDir: string): Promise<void> {
  const { unlink } = await import("node:fs/promises");

  await restoreNonConductorMcpServers(projectDir);

  try {
    await unlink(path.join(projectDir, ".mcp.json"));
    clog("meta:removeMcpConfig", `removed .mcp.json from ${projectDir}`);
  } catch {
    clog("meta:removeMcpConfig", `.mcp.json already gone from ${projectDir}`);
  }
}

export async function startMetaOrchestrator(projectDir: string): Promise<void> {
  initFileLogger(projectDir);
  clog("meta:start", `========== META ORCHESTRATOR START ==========`);
  clog("meta:start", `projectDir=${projectDir}`);
  clog("meta:start", `node=${process.version} pid=${process.pid}`);

  await refreshSettingsCache(projectDir);

  await Promise.all([
    ensureDir(aiDir(projectDir)),
    ensureDir(specsDir(projectDir)),
    ensureDir(logsDir(projectDir)),
    ensureDir(plansDir(projectDir)),
    ensureDir(issuesDir(projectDir)),
  ]);

  await installMcpConfig(projectDir);
  await disableNonConductorMcpServers(projectDir);
  await installAgentDefinitions(projectDir, "meta");
  await ensurePtyWrapper(projectDir);

  ensureSession(getTmuxSession(projectDir));
  configureStatusBar(getTmuxSession(projectDir), projectDir);
  configureKeybindings(getTmuxSession(projectDir), projectDir);

  const prompt = buildMetaPrompt(projectDir);
  const promptFile = path.join(specsDir(projectDir), "meta-prompt.txt");
  await writeText(promptFile, prompt);

  const metaModel = await getModelForAgent(projectDir, "meta");
  const { command, pipePath } = await writeLauncher({
    name: "meta",
    promptFile,
    specsPath: specsDir(projectDir),
    projectDir,
    model: metaModel,
    conductorEnv: {
      CONDUCTOR_PROJECT_DIR: projectDir,
      CONDUCTOR_ROLE: "meta",
    },
  });

  createWindowWithCommand(getTmuxSession(projectDir), "main", projectDir, command);
  setupLeftColumnLayout(getTmuxSession(projectDir), projectDir);

  const allPanes = listAllPanes(getTmuxSession(projectDir));
  clog("meta:start", `all panes after window creation:\n${allPanes}`);

  await new Promise((resolve) => setTimeout(resolve, 500));

  const startupParts = ["Initialize: check status and task list."];
  const startupState = await getState(projectDir);
  const unprocessed = startupState.sessions.filter(
    s => (s.status === "done" || s.status === "merged") && s.finishedAt
  );
  if (unprocessed.length > 0) {
    const ids = unprocessed.map(s => s.id).join(", ");
    startupParts.push(`Unprocessed completions: ${ids}. Check tasks.`);
  }
  const startupMessage = startupParts.join(" ");

  try {
    sendToPipe(pipePath, startupMessage);
    clog("meta:start", `initial pipe message sent`);
  } catch (err) {
    clogError("meta:start", `initial pipe message FAILED`, err);
    console.log("Warning: Initial pipe message failed (claude may still be starting).");
  }

  const state = await getState(projectDir);
  await setState(projectDir, { ...state, metaStatus: "running" });

  console.log("");
  console.log("Conductor V3 started");
  console.log(`Tmux session: ${getTmuxSession(projectDir)}`);
  console.log("");
  console.log("Navigation:");
  console.log("  Ctrl+B o   = next pane");
  console.log("  Ctrl+B d   = detach");
  console.log("");

  const tmux = spawn("tmux", ["attach", "-t", getTmuxSession(projectDir)], { stdio: "inherit" });

  startWatchdog(projectDir);

  await new Promise<void>((resolve) => {
    tmux.on("close", () => {
      clog("meta:start", `tmux attach returned`);
      resolve();
    });
    tmux.on("error", (err) => {
      clogError("meta:start", `tmux attach failed`, err);
      resolve();
    });
  });
  clog("meta:start", `========== META ORCHESTRATOR START COMPLETE ==========`);
}
