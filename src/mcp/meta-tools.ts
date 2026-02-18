import path from "node:path";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { sendToPipe, paneExists } from "../terminal/tmux.js";
import { getState, updateSessionInState, removeTaskLoopFromState, updateTaskLoopInState } from "./state-manager.js";
import { completeSession } from "../sessions/completion.js";
import { spawnTaskLoop, spawnDirectTask } from "../sessions/loop.js";
import { readTaskList, updateTask } from "../tasks/manager.js";
import { startSession, generateSessionId } from "../sessions/fork.js";
import { buildProjectPlannerPrompt } from "../sessions/prompts/project-planner.js";
import { getModelForAgent } from "../config/settings.js";
import { pipesDir } from "../config.js";
import { textResult, errorResult } from "./shared.js";
import { mcpLog } from "./logger.js";
import { clog } from "../utils/file-logger.js";

async function failTaskLoopForSession(agentId: string, reason: string, projectDir: string): Promise<void> {
  const state = await getState(projectDir);
  const loop = state.taskLoops.find(
    l => (l.plannerId === agentId || l.workerId === agentId) && l.status !== "completed" && l.status !== "failed",
  );
  if (loop) {
    await updateTaskLoopInState(projectDir, loop.taskId, {
      status: "failed",
      completedAt: new Date().toISOString(),
      error: reason,
    });
    await updateTask(projectDir, loop.taskId, { status: "failed" });
    clog("meta-tools:failTaskLoopForSession", `failed task loop for task ${loop.taskId} (${reason})`);
  }
}

export function registerMetaTools(server: McpServer, projectDir: string): void {

  server.tool(
    "conductor_get_status",
    "Get current sessions and task loop state. Includes live pane health for each session.",
    {},
    async () => {
      const state = await getState(projectDir);
      const taskList = await readTaskList(projectDir);

      const activeSessions = state.sessions
        .filter((s) => s.status === "running" || s.status === "merging")
        .map((s) => ({
          id: s.id,
          role: s.role,
          status: s.status,
          task: s.taskDescription,
          taskId: s.taskId,
          paneAlive: paneExists(s.tmuxPaneId),
        }));

      const activeLoops = state.taskLoops
        .filter((l) => l.status !== "completed" && l.status !== "failed")
        .map((l) => {
          // Check if the loop's sessions are actually alive
          const plannerSession = l.plannerId ? state.sessions.find(s => s.id === l.plannerId) : null;
          const workerSession = l.workerId ? state.sessions.find(s => s.id === l.workerId) : null;
          const activeSession = workerSession ?? plannerSession;
          const paneAlive = activeSession ? paneExists(activeSession.tmuxPaneId) : false;
          return { taskId: l.taskId, status: l.status, paneAlive };
        });

      return textResult({
        activeSessions,
        activeLoops,
        taskCount: taskList?.tasks.length ?? 0,
        completedTasks: taskList?.tasks.filter((t) => t.status === "completed").length ?? 0,
      });
    },
  );

  server.tool(
    "conductor_get_tasks",
    "Get the full task list with goal and all tasks.",
    {},
    async () => {
      const taskList = await readTaskList(projectDir);
      if (!taskList) return errorResult("No task list found. Run the project planner first.");
      return textResult(taskList);
    },
  );

  server.tool(
    "conductor_spawn_project_planner",
    "Spawn the interactive project planner for a new goal. The project planner works with the user to create the task list.",
    { goal: z.string().describe("The user's full goal/request for the project") },
    async ({ goal }) => {
      const existingTasks = await readTaskList(projectDir);
      if (existingTasks && existingTasks.tasks.length > 0) {
        return errorResult("A task list already exists. Use conductor_get_tasks() to see it.");
      }

      const id = generateSessionId("project-planner");
      const model = await getModelForAgent(projectDir, "project-planner");
      const prompt = buildProjectPlannerPrompt(id, goal, projectDir);

      await startSession({
        id,
        role: "project-planner",
        model,
        taskDescription: `[Project Planner] ${goal.slice(0, 100)}`,
        projectDir,
        appendSystemPrompt: prompt,
        cwd: projectDir,
      });

      mcpLog(`Spawned project planner ${id}`);
      return textResult(`Project planner spawned (${id}). It's interactive — the user will review the task list. You'll be notified when it's finalized.`);
    },
  );

  server.tool(
    "conductor_spawn_task_loop",
    "Start the planner → worker → verify loop for a task.",
    { taskId: z.number().describe("The task ID to start") },
    async ({ taskId }) => {
      const taskList = await readTaskList(projectDir);
      if (!taskList) return errorResult("No task list found.");

      const task = taskList.tasks.find((t) => t.id === taskId);
      if (!task) return errorResult(`Task ${taskId} not found.`);
      if (task.status !== "pending") return errorResult(`Task ${taskId} is ${task.status}, not pending.`);

      const state = await getState(projectDir);
      const existingLoop = state.taskLoops.find((l) => l.taskId === taskId);
      if (existingLoop && existingLoop.status !== "completed" && existingLoop.status !== "failed") {
        return errorResult(`Task ${taskId} already has an active loop (${existingLoop.status}).`);
      }

      await spawnTaskLoop(taskId, projectDir);
      mcpLog(`Spawned task loop for task ${taskId}`);
      return textResult(`Task loop started for task ${taskId}: ${task.title}. You'll be notified when it completes.`);
    },
  );

  server.tool(
    "conductor_spawn_direct_task",
    "Start a worker directly (no planner). Worker researches and implements. Use for implementation tasks, bug fixes, and non-architectural work.",
    { taskId: z.number().describe("The task ID to start") },
    async ({ taskId }) => {
      const taskList = await readTaskList(projectDir);
      if (!taskList) return errorResult("No task list found.");

      const task = taskList.tasks.find((t) => t.id === taskId);
      if (!task) return errorResult(`Task ${taskId} not found.`);
      if (task.status !== "pending") return errorResult(`Task ${taskId} is ${task.status}, not pending.`);

      const state = await getState(projectDir);
      const existingLoop = state.taskLoops.find((l) => l.taskId === taskId);
      if (existingLoop && existingLoop.status !== "completed" && existingLoop.status !== "failed") {
        return errorResult(`Task ${taskId} already has an active loop (${existingLoop.status}).`);
      }

      await spawnDirectTask(taskId, projectDir);
      mcpLog(`Spawned direct task for task ${taskId}`);
      return textResult(`Direct worker started for task ${taskId}: ${task.title}. Worker will research and implement. You'll be notified when it completes.`);
    },
  );

  server.tool(
    "conductor_stop_session",
    "Kill a session and clean up. Also fails the associated task loop if one exists.",
    { agentId: z.string().describe("The session agent ID to stop") },
    async ({ agentId }) => {
      await failTaskLoopForSession(agentId, "Session stopped manually", projectDir);
      await completeSession(agentId, projectDir);
      return textResult(`Session ${agentId} stopped and cleaned up.`);
    },
  );

  server.tool(
    "conductor_cleanup_session",
    "Force cleanup a stuck session. Also fails the associated task loop if one exists.",
    { agentId: z.string().describe("The session agent ID to cleanup") },
    async ({ agentId }) => {
      await failTaskLoopForSession(agentId, "Session force cleaned up", projectDir);
      await completeSession(agentId, projectDir);
      return textResult(`Session ${agentId} force cleaned up.`);
    },
  );

  server.tool(
    "conductor_restart_task",
    "Reset a task to pending so it can be retried. Removes any stale task loop.",
    { taskId: z.number().describe("The task ID to retry") },
    async ({ taskId }) => {
      // Remove stale task loop so a new one can be spawned
      const state = await getState(projectDir);
      const existingLoop = state.taskLoops.find(l => l.taskId === taskId);
      if (existingLoop) {
        // Clean up any running sessions associated with this loop
        const sessionIds = [existingLoop.plannerId, existingLoop.workerId].filter(Boolean) as string[];
        for (const sid of sessionIds) {
          const session = state.sessions.find(s => s.id === sid && s.status === "running");
          if (session) {
            await completeSession(sid, projectDir);
            clog("meta-tools:restart_task", `cleaned up running session ${sid}`);
          }
        }
        await removeTaskLoopFromState(projectDir, taskId);
        clog("meta-tools:restart_task", `removed stale task loop for task ${taskId}`);
      }

      await updateTask(projectDir, taskId, { status: "pending", completionNotes: null, planPath: null, workerNotes: null });
      return textResult(`Task ${taskId} reset to pending. Call conductor_spawn_task_loop(${taskId}) to retry.`);
    },
  );

  server.tool(
    "conductor_message_session",
    "Send a message to a running session.",
    {
      agentId: z.string().describe("The session agent ID"),
      message: z.string().describe("The message to send"),
    },
    async ({ agentId, message }) => {
      const state = await getState(projectDir);
      const session = state.sessions.find((s) => s.id === agentId);
      if (!session) return errorResult(`Session ${agentId} not found.`);
      if (session.status !== "running") return errorResult(`Session ${agentId} is ${session.status}, not running.`);

      const pipePath = path.join(pipesDir(projectDir), `${agentId}.pipe`);
      sendToPipe(pipePath, message);
      return textResult(`Message sent to ${agentId}.`);
    },
  );

  server.tool(
    "conductor_skip_task",
    "Skip a task (mark as skipped).",
    { taskId: z.number().describe("The task ID to skip") },
    async ({ taskId }) => {
      await updateTask(projectDir, taskId, { status: "skipped" });
      return textResult(`Task ${taskId} skipped.`);
    },
  );
}
