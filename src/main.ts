#!/usr/bin/env node

import path from "node:path";
import { startMetaOrchestrator } from "./meta/session.js";
import { getTmuxSession, aiDir, metaPipePath, pipesDir } from "./config.js";
import { killSession, ensurePaneKilled, hasSession, sendToPipe } from "./terminal/tmux.js";
import { getState, updateSessionInState } from "./mcp/state-manager.js";
import { removeAllWorktrees } from "./git/worktree.js";
import { ensureGitRepo, ensureInitialCommit } from "./git/operations.js";
import { removeDir } from "./utils/fs.js";
import * as log from "./utils/log.js";
import { clog, clogError, initFileLogger } from "./utils/file-logger.js";
import {
  getModelForAgent,
  getAllModelSettings,
  updateModelForAgent,
  resetModelForAgent,
  resetAllModels,
  parseAgentType,
  parseModelType,
} from "./config/settings.js";
import { ALL_AGENT_TYPES, AGENT_DESCRIPTIONS, DEFAULT_AGENT_MODELS } from "./config/agent-models.js";
import { readTaskList } from "./tasks/manager.js";
import { showMenu, promptInput } from "./utils/menu.js";
import { startSession, generateSessionId } from "./sessions/fork.js";
import { buildProjectPlannerPrompt } from "./sessions/prompts/project-planner.js";
import { buildQuickFixPrompt } from "./sessions/prompts/quick-fix.js";
import { buildDebugPrompt } from "./sessions/prompts/debug.js";
import { buildUserPlannerPrompt } from "./sessions/prompts/user-planner.js";
import { buildUserWorkerPrompt } from "./sessions/prompts/user-worker.js";
import { updateUserPlanInState, addTaskLoopToState } from "./mcp/state-manager.js";
import type { TaskLoop } from "./types.js";

type ParsedAction =
  | { action: "start" }
  | { action: "task"; task: string }
  | { action: "status" }
  | { action: "stop"; sessionId?: string }
  | { action: "cleanup" }
  | { action: "message"; target?: string; content: string }
  | { action: "settings"; subaction: "show" }
  | { action: "settings"; subaction: "set"; agentType: string; model: string }
  | { action: "settings"; subaction: "reset"; agentType?: string }
  | { action: "menu" }
  | { action: "help" };

function printUsage(): void {
  log.header("Conductor V3");
  console.log(`conductor -- Simplified Autonomous Coding System

Commands:
  conductor start                            Start orchestrator (attaches to tmux)
  conductor task "description"               Submit goal to project planner
  conductor status                           Show sessions and task list
  conductor stop [SESSION_ID]                Stop all or specific session
  conductor cleanup                          Full cleanup
  conductor message [SESSION_ID] "message"   Send message
  conductor settings                         Show model settings
  conductor settings set AGENT MODEL         Set model for agent type
  conductor settings reset [AGENT]           Reset model(s) to default

Examples:
  conductor start
  conductor task "build a TODO app with Express + React"
  conductor status
`);
}

function parseArgs(argv: string[]): ParsedAction {
  const args = argv.slice(2);

  if (args.length === 0 || args.includes("--help") || args.includes("-h")) {
    return { action: "help" };
  }

  const command = args[0];

  switch (command) {
    case "start":
      return { action: "start" };

    case "task": {
      const task = args[1];
      if (!task) {
        log.error("Task description required: conductor task \"description\"");
        return { action: "help" };
      }
      return { action: "task", task };
    }

    case "status":
      return { action: "status" };

    case "stop": {
      const sessionId = args[1];
      return { action: "stop", sessionId };
    }

    case "cleanup":
      return { action: "cleanup" };

    case "message": {
      if (args.length === 2) {
        return { action: "message", content: args[1] };
      }
      if (args.length >= 3) {
        return { action: "message", target: args[1], content: args[2] };
      }
      log.error("Message content required: conductor message [SESSION_ID] \"message\"");
      return { action: "help" };
    }

    case "menu":
      return { action: "menu" };

    case "settings": {
      const sub = args[1];
      if (sub === "set") {
        const agentType = args[2];
        const model = args[3];
        if (!agentType || !model) {
          log.error("Usage: conductor settings set <agent-type> <model>");
          return { action: "help" };
        }
        return { action: "settings", subaction: "set", agentType, model };
      }
      if (sub === "reset") {
        const agentType = args[2];
        return { action: "settings", subaction: "reset", agentType };
      }
      return { action: "settings", subaction: "show" };
    }

    default:
      log.error(`Unknown command: ${command}`);
      return { action: "help" };
  }
}

async function handleStart(projectDir: string): Promise<void> {
  clog("main:handleStart", `========== CONDUCTOR START ==========`);
  clog("main:handleStart", `projectDir=${projectDir}`);

  log.header("Conductor V3");
  log.info(`Project: ${projectDir}`);

  const tmuxSession = getTmuxSession(projectDir);
  killSession(tmuxSession);

  ensureGitRepo(projectDir);
  ensureInitialCommit(projectDir);

  await startMetaOrchestrator(projectDir);
}

async function handleTask(task: string, projectDir: string): Promise<void> {
  clog("main:handleTask", `task="${task}"`);

  notifyMetaIfRunning(projectDir, `NEW_TASK: ${task}`);
  log.success(`Task submitted: ${task}`);
}

async function handleStatus(projectDir: string): Promise<void> {
  const state = await getState(projectDir);
  const taskList = await readTaskList(projectDir);

  log.header("Conductor V3 Status");

  log.step("Meta", state.metaStatus);

  if (state.sessions.length > 0) {
    log.step("Sessions", `${state.sessions.length} total`);
    const sessionRows: [string, string][] = state.sessions
      .filter((s) => s.status !== "history")
      .map((session) => [
        session.id,
        `[${session.role}] ${session.status} - ${session.taskDescription}`,
      ]);
    if (sessionRows.length > 0) log.table(sessionRows);
  } else {
    log.info("No sessions running");
  }

  if (taskList) {
    log.step("Goal", taskList.goal.slice(0, 100));
    const completed = taskList.tasks.filter((t) => t.status === "completed").length;
    log.step("Tasks", `${completed}/${taskList.tasks.length} completed`);
    const taskRows: [string, string][] = taskList.tasks.map((t) => [
      `${t.id}`,
      `[${t.status}] ${t.title}`,
    ]);
    log.table(taskRows);
  }

  if (state.taskLoops.length > 0) {
    const activeLoops = state.taskLoops.filter((l) => l.status !== "completed" && l.status !== "failed");
    if (activeLoops.length > 0) {
      log.step("Active Loops", `${activeLoops.length}`);
      const loopRows: [string, string][] = activeLoops.map((l) => [
        `Task ${l.taskId}`,
        l.status,
      ]);
      log.table(loopRows);
    }
  }
}

async function handleStop(sessionId: string | undefined, projectDir: string): Promise<void> {
  clog("main:handleStop", `sessionId=${sessionId ?? "ALL"}`);

  if (sessionId) {
    const state = await getState(projectDir);
    const session = state.sessions.find((s) => s.id === sessionId);
    if (session) {
      await ensurePaneKilled(session.tmuxPaneId);
    }
    await updateSessionInState(projectDir, sessionId, {
      status: "failed",
      error: "stopped by user",
      finishedAt: new Date().toISOString(),
    });
    log.success(`Stopped session: ${sessionId}`);
  } else {
    killSession(getTmuxSession(projectDir));
    log.success("Stopped all agents");
  }
}

async function handleCleanup(projectDir: string): Promise<void> {
  clog("main:handleCleanup", `projectDir=${projectDir}`);

  killSession(getTmuxSession(projectDir));
  removeAllWorktrees(projectDir);

  const { restoreNonConductorMcpServers } = await import("./mcp/config-installer.js");
  await restoreNonConductorMcpServers(projectDir);

  await removeDir(aiDir(projectDir));

  const { removeMcpConfig } = await import("./meta/session.js");
  await removeMcpConfig(projectDir);

  log.success("Cleanup complete");
}

function notifyMetaIfRunning(projectDir: string, message: string): void {
  if (hasSession(getTmuxSession(projectDir))) {
    try {
      sendToPipe(metaPipePath(projectDir), message);
    } catch {
      log.warn("Could not reach meta-orchestrator");
    }
  }
}

async function handleMessage(
  target: string | undefined,
  content: string,
  projectDir: string,
): Promise<void> {
  clog("main:handleMessage", `target=${target ?? "meta"} content=${content.slice(0, 200)}`);

  if (target) {
    const state = await getState(projectDir);
    const session = state.sessions.find((s) => s.id === target);
    if (!session) {
      log.error(`Session ${target} not found`);
      return;
    }
    const pipePath = path.join(pipesDir(projectDir), `${target}.pipe`);
    sendToPipe(pipePath, content);
    log.success(`Message sent to ${target}`);
  } else {
    sendToPipe(metaPipePath(projectDir), content);
    log.success("Message sent to meta-orchestrator");
  }
}

async function handleSettingsShow(projectDir: string): Promise<void> {
  const settings = await getAllModelSettings(projectDir);

  log.header("Agent Model Settings");
  console.log("");

  const rows: [string, string, string, string][] = [];
  for (const agentType of ALL_AGENT_TYPES) {
    const { model, isOverride } = settings[agentType];
    const status = isOverride ? "(override)" : "";
    const description = AGENT_DESCRIPTIONS[agentType];
    rows.push([agentType, model, status, description]);
  }

  const maxAgent = Math.max(...rows.map(r => r[0].length));
  const maxModel = Math.max(...rows.map(r => r[1].length));
  const maxStatus = Math.max(...rows.map(r => r[2].length));

  for (const [agent, model, status, desc] of rows) {
    const agentPad = agent.padEnd(maxAgent);
    const modelPad = model.padEnd(maxModel);
    const statusPad = status.padEnd(maxStatus);
    console.log(`  ${agentPad}  ${modelPad}  ${statusPad}  ${desc}`);
  }

  console.log("");
  console.log("Usage:");
  console.log("  conductor settings set <agent> <model>   Set model for agent (opus/sonnet/haiku)");
  console.log("  conductor settings reset [agent]         Reset to default(s)");
}

async function handleSettingsSet(
  projectDir: string,
  agentTypeStr: string,
  modelStr: string,
): Promise<void> {
  const agentType = parseAgentType(agentTypeStr);
  if (!agentType) {
    log.error(`Unknown agent type: ${agentTypeStr}`);
    log.info(`Valid agent types: ${ALL_AGENT_TYPES.join(", ")}`);
    return;
  }

  const model = parseModelType(modelStr);
  if (!model) {
    log.error(`Unknown model: ${modelStr}`);
    log.info("Valid models: opus, sonnet, haiku");
    return;
  }

  await updateModelForAgent(projectDir, agentType, model);

  const defaultModel = DEFAULT_AGENT_MODELS[agentType];
  if (model === defaultModel) {
    log.success(`Set ${agentType} to ${model} (this is the default)`);
  } else {
    log.success(`Set ${agentType} to ${model} (default: ${defaultModel})`);
  }
}

async function handleSettingsReset(projectDir: string, agentTypeStr?: string): Promise<void> {
  if (agentTypeStr) {
    const agentType = parseAgentType(agentTypeStr);
    if (!agentType) {
      log.error(`Unknown agent type: ${agentTypeStr}`);
      log.info(`Valid agent types: ${ALL_AGENT_TYPES.join(", ")}`);
      return;
    }

    await resetModelForAgent(projectDir, agentType);
    const defaultModel = DEFAULT_AGENT_MODELS[agentType];
    log.success(`Reset ${agentType} to default (${defaultModel})`);
  } else {
    await resetAllModels(projectDir);
    log.success("Reset all agent models to defaults");
  }
}

async function handleMenu(projectDir: string): Promise<void> {
  const selected = await showMenu("Conductor Menu", [
    { key: "project-planner", label: "Project Planner", description: "Interactive planning session" },
    { key: "quick-fix", label: "Quick Fix", description: "Small targeted changes" },
    { key: "debug", label: "Debug Session", description: "Interactive debugging" },
    { key: "planner", label: "Planner", description: "Create a detailed implementation plan" },
    { key: "implement-plan", label: "Implement Plan", description: "Execute a stored plan" },
    { key: "status", label: "Status", description: "View sessions and tasks" },
    { key: "settings", label: "Settings", description: "Configure agent models" },
    { key: "quit", label: "Quit Conductor", description: "Stop all sessions and exit" },
    { key: "exit", label: "Exit Menu" },
  ]);

  if (!selected || selected.key === "exit") {
    process.exit(0);
  }

  switch (selected.key) {
    case "project-planner":
      await handleMenuProjectPlanner(projectDir);
      break;
    case "quick-fix":
      await handleMenuQuickFix(projectDir);
      break;
    case "debug":
      await handleMenuDebug(projectDir);
      break;
    case "planner":
      await handleMenuPlanner(projectDir);
      break;
    case "implement-plan":
      await handleMenuImplementPlan(projectDir);
      break;
    case "status":
      await handleStatus(projectDir);
      break;
    case "settings":
      await handleSettingsShow(projectDir);
      break;
    case "quit":
      await handleMenuQuit(projectDir);
      break;
  }
}

async function handleMenuQuit(projectDir: string): Promise<void> {
  const tmuxSession = getTmuxSession(projectDir);
  killSession(tmuxSession);
  log.success("Conductor stopped");
  process.exit(0);
}

async function handleMenuProjectPlanner(projectDir: string): Promise<void> {
  const tmuxSession = getTmuxSession(projectDir);
  if (!hasSession(tmuxSession)) {
    log.error("Conductor is not running. Start with: conductor start");
    return;
  }

  const existingTasks = await readTaskList(projectDir);
  if (existingTasks && existingTasks.tasks.length > 0) {
    log.error("A task list already exists. Cannot start a new planner.");
    return;
  }

  const id = generateSessionId("project-planner");
  const model = await getModelForAgent(projectDir, "project-planner");
  const goal = "The user wants to plan a project. Ask them what they want to build and help them create a comprehensive plan.";
  const prompt = buildProjectPlannerPrompt(id, goal, projectDir);

  const session = await startSession({
    id,
    role: "project-planner",
    model,
    taskDescription: "[Project Planner] Interactive session",
    projectDir,
    appendSystemPrompt: prompt,
    cwd: projectDir,
    interactive: true,
    initMessage: "Hello! I'm the project planner. What would you like to build? Describe your project and I'll help you create a comprehensive plan.",
  });

  notifyMetaIfRunning(projectDir, "[Menu] User started project planner. Standby — you'll be notified when the task list is finalized.");

  console.log(`SELECT_PANE:${session.tmuxPaneId}`);
}

async function handleMenuQuickFix(projectDir: string): Promise<void> {
  const tmuxSession = getTmuxSession(projectDir);
  if (!hasSession(tmuxSession)) {
    log.error("Conductor is not running. Start with: conductor start");
    return;
  }

  const task = await promptInput("What do you want to fix?");
  if (!task) {
    log.info("No task provided.");
    return;
  }

  const id = generateSessionId("quick-fix");
  const model = await getModelForAgent(projectDir, "quick-fix");
  const prompt = buildQuickFixPrompt(id, task, projectDir);

  const session = await startSession({
    id,
    role: "quick-fix",
    model,
    taskDescription: `[Quick Fix] ${task}`,
    projectDir,
    appendSystemPrompt: prompt,
    cwd: projectDir,
    interactive: true,
    initMessage: `Quick fix task: ${task}. Read the relevant code and start fixing.`,
  });

  notifyMetaIfRunning(projectDir, `[Menu] User started quick-fix session: ${task}`);
  console.log(`SELECT_PANE:${session.tmuxPaneId}`);
}

async function handleMenuDebug(projectDir: string): Promise<void> {
  const tmuxSession = getTmuxSession(projectDir);
  if (!hasSession(tmuxSession)) {
    log.error("Conductor is not running. Start with: conductor start");
    return;
  }

  const id = generateSessionId("debug");
  const model = await getModelForAgent(projectDir, "debug");
  const prompt = buildDebugPrompt(id, projectDir);

  const session = await startSession({
    id,
    role: "debug",
    model,
    taskDescription: "[Debug] Interactive debugging session",
    projectDir,
    appendSystemPrompt: prompt,
    cwd: projectDir,
    interactive: true,
    initMessage: "Debug session started. Ask the user what they want to debug.",
  });

  notifyMetaIfRunning(projectDir, "[Menu] User started debug session.");
  console.log(`SELECT_PANE:${session.tmuxPaneId}`);
}

async function handleMenuPlanner(projectDir: string): Promise<void> {
  const tmuxSession = getTmuxSession(projectDir);
  if (!hasSession(tmuxSession)) {
    log.error("Conductor is not running. Start with: conductor start");
    return;
  }

  const task = await promptInput("What do you want to plan?");
  if (!task) {
    log.info("No task provided.");
    return;
  }

  const id = generateSessionId("user-planner");
  const model = await getModelForAgent(projectDir, "user-planner");
  const prompt = buildUserPlannerPrompt(id, task, projectDir);

  const session = await startSession({
    id,
    role: "user-planner",
    model,
    taskDescription: `[Planner] ${task}`,
    projectDir,
    appendSystemPrompt: prompt,
    cwd: projectDir,
    interactive: true,
    initMessage: `Planning task: ${task}. Research the codebase and create implementation options.`,
  });

  notifyMetaIfRunning(projectDir, `[Menu] User started planner session: ${task}`);
  console.log(`SELECT_PANE:${session.tmuxPaneId}`);
}

async function handleMenuImplementPlan(projectDir: string): Promise<void> {
  const tmuxSession = getTmuxSession(projectDir);
  if (!hasSession(tmuxSession)) {
    log.error("Conductor is not running. Start with: conductor start");
    return;
  }

  const state = await getState(projectDir);
  const plans = (state.userPlans ?? []).filter((p) => p.status === "completed");

  if (plans.length === 0) {
    log.info("No plans available. Create one via the Planner menu option.");
    return;
  }

  const menuItems = plans.map((p) => ({
    key: p.id,
    label: p.title,
    description: p.planPath,
  }));
  menuItems.push({ key: "back", label: "Back", description: "Return to menu" });

  const selected = await showMenu("Select a plan to implement", menuItems);
  if (!selected || selected.key === "back") return;

  const plan = plans.find((p) => p.id === selected.key);
  if (!plan) return;

  await updateUserPlanInState(projectDir, plan.id, { status: "implementing" });

  const id = generateSessionId("user-worker");
  const model = await getModelForAgent(projectDir, "worker");
  const prompt = buildUserWorkerPrompt(id, plan.title, plan.planPath, projectDir);

  // Use a unique negative taskId so it doesn't collide with real tasks
  const syntheticTaskId = -(Date.now() % 1_000_000);

  const loop: TaskLoop = {
    taskId: syntheticTaskId,
    status: "implementing",
    plannerId: null,
    workerId: id,
    verifyFixLoopId: null,
    createdAt: new Date().toISOString(),
    completedAt: null,
    error: null,
    userPlanId: plan.id,
    userPlanPath: plan.planPath,
    userPlanTitle: plan.title,
  };
  await addTaskLoopToState(projectDir, loop);

  await startSession({
    id,
    role: "worker",
    model,
    taskDescription: `[Implement Plan] ${plan.title}`,
    projectDir,
    appendSystemPrompt: prompt,
    cwd: projectDir,
    taskId: syntheticTaskId,
    initMessage: `Implement the plan: ${plan.title}. Read it via conductor_read_context("${plan.planPath}") and start implementing.`,
  });

  notifyMetaIfRunning(projectDir, `[Menu] User started plan implementation: ${plan.title} (worker: ${id})`);
  log.success(`Worker ${id} spawned to implement: ${plan.title}`);
}

async function main(): Promise<void> {
  const parsed = parseArgs(process.argv);
  const projectDir = process.cwd();
  initFileLogger(projectDir);

  switch (parsed.action) {
    case "help":
      printUsage();
      return;

    case "start":
      await handleStart(projectDir);
      return;

    case "task":
      await handleTask(parsed.task, projectDir);
      return;

    case "status":
      await handleStatus(projectDir);
      return;

    case "stop":
      await handleStop(parsed.sessionId, projectDir);
      return;

    case "cleanup":
      await handleCleanup(projectDir);
      return;

    case "menu":
      await handleMenu(projectDir);
      return;

    case "message":
      await handleMessage(parsed.target, parsed.content, projectDir);
      return;

    case "settings":
      switch (parsed.subaction) {
        case "set":
          await handleSettingsSet(projectDir, parsed.agentType, parsed.model);
          return;
        case "reset":
          await handleSettingsReset(projectDir, parsed.agentType);
          return;
        default:
          await handleSettingsShow(projectDir);
          return;
      }
  }
}

main().catch((err) => {
  clogError("main", "fatal error", err);
  log.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
