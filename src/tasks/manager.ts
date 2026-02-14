import path from "node:path";
import { aiDir } from "../config.js";
import { readJson, writeJson, exists, ensureDir } from "../utils/fs.js";
import { clog } from "../utils/file-logger.js";
import type { TaskList, Task, TaskStatus } from "../types.js";

function tasksFile(projectDir: string): string {
  return path.join(aiDir(projectDir), "tasks.json");
}

export async function readTaskList(projectDir: string): Promise<TaskList | null> {
  const file = tasksFile(projectDir);
  if (!(await exists(file))) return null;
  return readJson<TaskList>(file);
}

export async function writeTaskList(projectDir: string, taskList: TaskList): Promise<void> {
  await ensureDir(aiDir(projectDir));
  const updated: TaskList = { ...taskList, updatedAt: new Date().toISOString() };
  await writeJson(tasksFile(projectDir), updated);
  clog("tasks:manager", `wrote task list: ${updated.tasks.length} tasks`);
}

export async function createTaskList(projectDir: string, goal: string, tasks: Omit<Task, "status" | "completionNotes" | "planPath" | "workerNotes">[]): Promise<TaskList> {
  const taskList: TaskList = {
    goal,
    tasks: tasks.map((t) => ({
      ...t,
      status: "pending" as const,
      completionNotes: null,
      planPath: null,
      workerNotes: null,
    })),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  await writeTaskList(projectDir, taskList);
  return taskList;
}

export async function getTask(projectDir: string, taskId: number): Promise<Task | null> {
  const taskList = await readTaskList(projectDir);
  if (!taskList) return null;
  return taskList.tasks.find((t) => t.id === taskId) ?? null;
}

export async function updateTask(projectDir: string, taskId: number, update: Partial<Task>): Promise<TaskList> {
  const taskList = await readTaskList(projectDir);
  if (!taskList) throw new Error("No task list found");
  const updated: TaskList = {
    ...taskList,
    tasks: taskList.tasks.map((t) => (t.id === taskId ? { ...t, ...update } : t)),
  };
  await writeTaskList(projectDir, updated);
  return updated;
}

export async function getNextPendingTask(projectDir: string): Promise<Task | null> {
  const taskList = await readTaskList(projectDir);
  if (!taskList) return null;
  return taskList.tasks.find((t) => t.status === "pending") ?? null;
}

export async function getActiveTask(projectDir: string): Promise<Task | null> {
  const taskList = await readTaskList(projectDir);
  if (!taskList) return null;
  return taskList.tasks.find((t) => t.status === "active") ?? null;
}

export interface TaskChange {
  action: "add" | "modify" | "remove" | "reorder";
  taskId?: number;
  title?: string;
  description?: string;
  afterTaskId?: number;
}

export async function applyTaskChanges(projectDir: string, changes: TaskChange[]): Promise<TaskList> {
  const taskList = await readTaskList(projectDir);
  if (!taskList) throw new Error("No task list found");

  let tasks = [...taskList.tasks];

  for (const change of changes) {
    switch (change.action) {
      case "add": {
        const maxId = tasks.reduce((max, t) => Math.max(max, t.id), 0);
        const newTask: Task = {
          id: maxId + 1,
          title: change.title ?? "Untitled",
          description: change.description ?? "",
          status: "pending",
          completionNotes: null,
          planPath: null,
          workerNotes: null,
        };
        if (change.afterTaskId !== undefined) {
          const idx = tasks.findIndex((t) => t.id === change.afterTaskId);
          tasks.splice(idx + 1, 0, newTask);
        } else {
          tasks.push(newTask);
        }
        break;
      }
      case "modify": {
        if (change.taskId === undefined) break;
        tasks = tasks.map((t) => {
          if (t.id !== change.taskId) return t;
          if (t.status === "completed" || t.status === "active") return t;
          return {
            ...t,
            ...(change.title !== undefined ? { title: change.title } : {}),
            ...(change.description !== undefined ? { description: change.description } : {}),
          };
        });
        break;
      }
      case "remove": {
        if (change.taskId === undefined) break;
        const target = tasks.find((t) => t.id === change.taskId);
        if (target && target.status !== "completed" && target.status !== "active") {
          tasks = tasks.filter((t) => t.id !== change.taskId);
        }
        break;
      }
      case "reorder": {
        if (change.taskId === undefined || change.afterTaskId === undefined) break;
        const task = tasks.find((t) => t.id === change.taskId);
        if (!task || task.status === "completed" || task.status === "active") break;
        tasks = tasks.filter((t) => t.id !== change.taskId);
        const idx = tasks.findIndex((t) => t.id === change.afterTaskId);
        tasks.splice(idx + 1, 0, task);
        break;
      }
    }
  }

  const updated: TaskList = { ...taskList, tasks };
  await writeTaskList(projectDir, updated);
  return updated;
}
