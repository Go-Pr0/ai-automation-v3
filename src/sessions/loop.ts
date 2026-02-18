import path from "node:path";
import { startSession, generateSessionId } from "./fork.js";
import { readTaskList, updateTask, getTask } from "../tasks/manager.js";
import { getState, addTaskLoopToState, updateTaskLoopInState, removeTaskLoopFromState, updateUserPlanInState } from "../mcp/state-manager.js";
import { buildPlannerPrompt } from "./prompts/planner.js";
import { buildWorkerPrompt } from "./prompts/worker.js";
import { buildDirectWorkerPrompt } from "./prompts/direct-worker.js";
import { notifyMeta } from "../mcp/shared.js";
import { completeSession } from "./completion.js";
import { plansDir } from "../config.js";
import { getModelForAgent } from "../config/settings.js";
import { ensureDir, writeText } from "../utils/fs.js";
import { clog, clogError } from "../utils/file-logger.js";
import { startVerifyFixLoop } from "./verify-fix-loop.js";
import type { TaskLoop } from "../types.js";

export async function spawnTaskLoop(taskId: number, projectDir: string): Promise<void> {
  const taskList = await readTaskList(projectDir);
  if (!taskList) throw new Error("No task list found");

  const task = taskList.tasks.find((t) => t.id === taskId);
  if (!task) throw new Error(`Task ${taskId} not found`);

  await updateTask(projectDir, taskId, { status: "active" });

  const plannerId = generateSessionId(`planner-task-${taskId}`);

  const loop: TaskLoop = {
    taskId,
    status: "planning",
    plannerId,
    workerId: null,
    verifyFixLoopId: null,
    createdAt: new Date().toISOString(),
    completedAt: null,
    error: null,
    userPlanId: null,
    userPlanPath: null,
    userPlanTitle: null,
  };

  await addTaskLoopToState(projectDir, loop);

  try {
    const plannerModel = await getModelForAgent(projectDir, "planner");
    const prompt = buildPlannerPrompt(plannerId, task, taskList, projectDir);

    await startSession({
      id: plannerId,
      role: "planner",
      model: plannerModel,
      taskDescription: `[Planner] Task ${taskId}: ${task.title}`,
      projectDir,
      appendSystemPrompt: prompt,
      cwd: projectDir,
      taskId,
    });

    clog("loop:spawnTaskLoop", `Started planner ${plannerId} for task ${taskId}`);
  } catch (err) {
    // Rollback: remove the task loop and reset task to pending
    clogError("loop:spawnTaskLoop", `Failed to start planner for task ${taskId}, rolling back`, err);
    await removeTaskLoopFromState(projectDir, taskId);
    await updateTask(projectDir, taskId, { status: "pending" });
    throw err;
  }
}

export async function spawnDirectTask(taskId: number, projectDir: string): Promise<void> {
  const taskList = await readTaskList(projectDir);
  if (!taskList) throw new Error("No task list found");

  const task = taskList.tasks.find((t) => t.id === taskId);
  if (!task) throw new Error(`Task ${taskId} not found`);

  await updateTask(projectDir, taskId, { status: "active" });

  const workerId = generateSessionId(`direct-worker-task-${taskId}`);

  const loop: TaskLoop = {
    taskId,
    status: "implementing",
    plannerId: null,
    workerId,
    verifyFixLoopId: null,
    createdAt: new Date().toISOString(),
    completedAt: null,
    error: null,
    userPlanId: null,
    userPlanPath: null,
    userPlanTitle: null,
  };

  await addTaskLoopToState(projectDir, loop);

  try {
    const workerModel = await getModelForAgent(projectDir, "worker");
    const prompt = buildDirectWorkerPrompt(workerId, task, taskList);

    await startSession({
      id: workerId,
      role: "worker",
      model: workerModel,
      taskDescription: `[Direct Worker] Task ${taskId}: ${task.title}`,
      projectDir,
      appendSystemPrompt: prompt,
      cwd: projectDir,
      taskId,
    });

    clog("loop:spawnDirectTask", `Started direct worker ${workerId} for task ${taskId}`);
  } catch (err) {
    clogError("loop:spawnDirectTask", `Failed to start direct worker for task ${taskId}, rolling back`, err);
    await removeTaskLoopFromState(projectDir, taskId);
    await updateTask(projectDir, taskId, { status: "pending" });
    throw err;
  }
}

export async function progressAfterPlanSubmitted(
  plannerId: string,
  planMarkdown: string,
  projectDir: string,
): Promise<void> {
  const state = await getState(projectDir);
  const loop = state.taskLoops.find((l) => l.plannerId === plannerId);
  if (!loop) {
    clogError("loop:progressAfterPlan", `No loop found for planner ${plannerId}`, null);
    return;
  }
  if (loop.status !== "planning") {
    clog("loop:progressAfterPlan", `Loop for task ${loop.taskId} is ${loop.status}, not planning`);
    return;
  }

  const dir = plansDir(projectDir);
  await ensureDir(dir);
  const planPath = path.join(dir, `task-${loop.taskId}-plan.md`);
  await writeText(planPath, planMarkdown);

  await updateTask(projectDir, loop.taskId, { planPath: `.ai/plans/task-${loop.taskId}-plan.md` });

  await completeSession(plannerId, projectDir);

  const taskList = await readTaskList(projectDir);
  if (!taskList) return;
  const task = taskList.tasks.find((t) => t.id === loop.taskId);
  if (!task) return;

  const workerId = generateSessionId(`worker-task-${loop.taskId}`);
  await updateTaskLoopInState(projectDir, loop.taskId, {
    status: "implementing",
    workerId,
  });

  const workerModel = await getModelForAgent(projectDir, "worker");
  const workerPrompt = buildWorkerPrompt(
    workerId,
    task,
    taskList,
    `.ai/plans/task-${loop.taskId}-plan.md`,
  );

  await startSession({
    id: workerId,
    role: "worker",
    model: workerModel,
    taskDescription: `[Worker] Task ${loop.taskId}: ${task.title}`,
    projectDir,
    appendSystemPrompt: workerPrompt,
    cwd: projectDir,
    taskId: loop.taskId,
  });

  clog("loop:progressAfterPlan", `Plan submitted, spawned worker ${workerId} for task ${loop.taskId}`);
}

export async function progressAfterWorkerDone(
  workerId: string,
  summary: string,
  mergeSha: string,
  projectDir: string,
  workerNotes?: string,
): Promise<void> {
  const state = await getState(projectDir);
  const loop = state.taskLoops.find((l) => l.workerId === workerId);
  if (!loop) {
    clogError("loop:progressAfterWorker", `No loop found for worker ${workerId}`, null);
    return;
  }

  // User-plan worker: get context from the TaskLoop itself
  const isUserPlan = loop.userPlanId !== null;

  let planPath: string;
  let taskTitle: string;
  let taskDescription: string;
  let goal: string;

  if (isUserPlan) {
    planPath = loop.userPlanPath!;
    taskTitle = loop.userPlanTitle!;
    taskDescription = `Implement plan: ${taskTitle}`;
    goal = taskTitle;
  } else {
    await updateTask(projectDir, loop.taskId, {
      completionNotes: summary,
      workerNotes: workerNotes ?? null,
    });

    const taskList = await readTaskList(projectDir);
    if (!taskList) return;
    const task = taskList.tasks.find((t) => t.id === loop.taskId);
    if (!task) return;

    planPath = task.planPath ?? `.ai/plans/task-${loop.taskId}-plan.md`;
    taskTitle = task.title;
    taskDescription = task.description;
    goal = taskList.goal;
  }

  await updateTaskLoopInState(projectDir, loop.taskId, { status: "verifying" });

  const vfLoop = await startVerifyFixLoop(
    loop.taskId,
    planPath,
    taskTitle,
    taskDescription,
    goal,
    projectDir,
  );

  await updateTaskLoopInState(projectDir, loop.taskId, { verifyFixLoopId: vfLoop.id });

  clog("loop:progressAfterWorker", `Worker done, started verify-fix loop for task ${loop.taskId}`);
}

export async function progressAfterVerifySuccess(
  taskId: number,
  projectDir: string,
): Promise<void> {
  const state = await getState(projectDir);
  const loop = state.taskLoops.find((l) => l.taskId === taskId);
  const isUserPlan = loop?.userPlanId !== null && loop?.userPlanId !== undefined;

  await updateTaskLoopInState(projectDir, taskId, {
    status: "completed",
    completedAt: new Date().toISOString(),
  });

  if (isUserPlan) {
    await updateUserPlanInState(projectDir, loop!.userPlanId!, {
      status: "implemented",
      implementedAt: new Date().toISOString(),
    });
    notifyMeta(projectDir, `[Plan] "${loop!.userPlanTitle}" IMPLEMENTED — verified clean`);
    clog("loop:progressAfterVerify", `User plan ${loop!.userPlanId} implemented`);
  } else {
    await updateTask(projectDir, taskId, { status: "completed" });
    const task = await getTask(projectDir, taskId);
    const summary = task?.completionNotes ?? "completed";
    notifyMeta(projectDir, `[Task ${taskId}] COMPLETED — ${summary}`);
    clog("loop:progressAfterVerify", `Task ${taskId} completed`);
  }
}

export async function progressAfterVerifyFailed(
  taskId: number,
  reason: string,
  projectDir: string,
): Promise<void> {
  const state = await getState(projectDir);
  const loop = state.taskLoops.find((l) => l.taskId === taskId);
  const isUserPlan = loop?.userPlanId !== null && loop?.userPlanId !== undefined;

  await updateTaskLoopInState(projectDir, taskId, {
    status: "failed",
    completedAt: new Date().toISOString(),
    error: reason,
  });

  if (isUserPlan) {
    await updateUserPlanInState(projectDir, loop!.userPlanId!, {
      status: "completed",
    });
    notifyMeta(projectDir, `[Plan] "${loop!.userPlanTitle}" FAILED — ${reason}`);
    clog("loop:progressAfterVerifyFailed", `User plan ${loop!.userPlanId} failed: ${reason}`);
  } else {
    await updateTask(projectDir, taskId, { status: "failed" });
    notifyMeta(projectDir, `[Task ${taskId}] FAILED — ${reason}`);
    clog("loop:progressAfterVerifyFailed", `Task ${taskId} failed: ${reason}`);
  }
}
