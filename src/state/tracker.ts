import fs from "node:fs";
import path from "node:path";
import { stateFile, aiDir } from "../config.js";
import { readJson, writeJson, exists } from "../utils/fs.js";
import { clog } from "../utils/file-logger.js";
import type { ConductorState, SessionAgent, TaskLoop, VerifyFixLoop, UserPlan } from "../types.js";

const STATE_LOCK_FILENAME = "state.lock";
const STATE_LOCK_STALE_MS = 10_000;
const STATE_LOCK_RETRY_MS = 100;
const STATE_LOCK_MAX_RETRIES = 50;

function stateLockPath(projectDir: string): string {
  return path.join(aiDir(projectDir), STATE_LOCK_FILENAME);
}

function isStateLockStale(filePath: string): boolean {
  try {
    const stat = fs.statSync(filePath);
    return Date.now() - stat.mtimeMs > STATE_LOCK_STALE_MS;
  } catch {
    return true;
  }
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function acquireStateLock(projectDir: string): Promise<void> {
  const filePath = stateLockPath(projectDir);
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });

  for (let attempt = 0; attempt < STATE_LOCK_MAX_RETRIES; attempt++) {
    try {
      const fd = fs.openSync(filePath, fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY);
      fs.writeSync(fd, `${process.pid}\n${new Date().toISOString()}\n`);
      fs.closeSync(fd);
      return;
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== "EEXIST") throw err;

      if (isStateLockStale(filePath)) {
        try {
          fs.unlinkSync(filePath);
        } catch {
          // Another process may have already removed it
        }
        continue;
      }

      await sleepMs(STATE_LOCK_RETRY_MS);
    }
  }

  throw new Error("Failed to acquire state lock after 5 seconds");
}

function releaseStateLock(projectDir: string): void {
  try {
    fs.unlinkSync(stateLockPath(projectDir));
  } catch {
    // Lock may already be gone
  }
}

export async function withStateLock<T>(projectDir: string, fn: () => Promise<T>): Promise<T> {
  await acquireStateLock(projectDir);
  try {
    const result = await fn();
    releaseStateLock(projectDir);
    return result;
  } catch (err) {
    releaseStateLock(projectDir);
    throw err;
  }
}

export async function loadState(projectDir: string): Promise<ConductorState | null> {
  const file = stateFile(projectDir);
  const fileExists = await exists(file);
  if (fileExists) {
    const state = await readJson<ConductorState>(file);
    if (!state.taskLoops) {
      (state as ConductorState).taskLoops = [];
    }
    if (!state.verifyFixLoops) {
      (state as ConductorState).verifyFixLoops = [];
    }
    if (!state.userPlans) {
      (state as ConductorState).userPlans = [];
    }
    return state;
  }
  return null;
}

export async function saveState(projectDir: string, state: ConductorState): Promise<void> {
  const updated: ConductorState = {
    ...state,
    updatedAt: new Date().toISOString(),
  };
  await writeJson(stateFile(projectDir), updated);
}

export function createInitialState(projectDir: string): ConductorState {
  return {
    sessions: [],
    taskLoops: [],
    verifyFixLoops: [],
    userPlans: [],
    metaStatus: "idle",
    projectDir,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

export function updateSession(
  state: ConductorState,
  sessionId: string,
  update: Partial<SessionAgent>,
): ConductorState {
  return {
    ...state,
    sessions: state.sessions.map((s) =>
      s.id === sessionId ? { ...s, ...update } : s,
    ),
  };
}

export function addSession(
  state: ConductorState,
  session: SessionAgent,
): ConductorState {
  return {
    ...state,
    sessions: [...state.sessions, session],
  };
}

export function addTaskLoop(
  state: ConductorState,
  loop: TaskLoop,
): ConductorState {
  return {
    ...state,
    taskLoops: [...state.taskLoops, loop],
  };
}

export function removeTaskLoop(
  state: ConductorState,
  taskId: number,
): ConductorState {
  return {
    ...state,
    taskLoops: state.taskLoops.filter((l) => l.taskId !== taskId),
  };
}

export function updateTaskLoop(
  state: ConductorState,
  taskId: number,
  update: Partial<TaskLoop>,
): ConductorState {
  return {
    ...state,
    taskLoops: state.taskLoops.map((l) =>
      l.taskId === taskId ? { ...l, ...update } : l,
    ),
  };
}

export function addVerifyFixLoop(
  state: ConductorState,
  loop: VerifyFixLoop,
): ConductorState {
  return {
    ...state,
    verifyFixLoops: [...state.verifyFixLoops, loop],
  };
}

export function updateVerifyFixLoop(
  state: ConductorState,
  loopId: string,
  update: Partial<VerifyFixLoop>,
): ConductorState {
  return {
    ...state,
    verifyFixLoops: state.verifyFixLoops.map((l) =>
      l.id === loopId ? { ...l, ...update } : l,
    ),
  };
}

export function findVerifyFixLoopByVerifier(
  state: ConductorState,
  verifierId: string,
): VerifyFixLoop | undefined {
  return state.verifyFixLoops.find((l) =>
    l.iterations.some((it) => it.verifierId === verifierId),
  );
}

export function addUserPlan(
  state: ConductorState,
  plan: UserPlan,
): ConductorState {
  return {
    ...state,
    userPlans: [...(state.userPlans ?? []), plan],
  };
}

export function updateUserPlan(
  state: ConductorState,
  planId: string,
  update: Partial<UserPlan>,
): ConductorState {
  return {
    ...state,
    userPlans: (state.userPlans ?? []).map((p) =>
      p.id === planId ? { ...p, ...update } : p,
    ),
  };
}

export function findVerifyFixLoopByFixer(
  state: ConductorState,
  fixerId: string,
): VerifyFixLoop | undefined {
  return state.verifyFixLoops.find((l) =>
    l.iterations.some((it) => it.fixerId === fixerId),
  );
}
