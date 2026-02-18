import {
  loadState,
  saveState,
  createInitialState,
  updateSession,
  addSession,
  addTaskLoop,
  removeTaskLoop,
  updateTaskLoop,
  addVerifyFixLoop,
  updateVerifyFixLoop,
  addUserPlan,
  updateUserPlan,
  findVerifyFixLoopByVerifier,
  findVerifyFixLoopByFixer,
  withStateLock,
} from "../state/tracker.js";
import type { ConductorState, SessionAgent, TaskLoop, VerifyFixLoop, UserPlan } from "../types.js";

export async function getState(projectDir: string): Promise<ConductorState> {
  const existing = await loadState(projectDir);
  if (existing) return existing;
  const initial = createInitialState(projectDir);
  await saveState(projectDir, initial);
  return initial;
}

export async function setState(
  projectDir: string,
  state: ConductorState,
): Promise<void> {
  return withStateLock(projectDir, async () => {
    await saveState(projectDir, state);
  });
}

export async function addSessionToState(
  projectDir: string,
  session: SessionAgent,
): Promise<ConductorState> {
  return withStateLock(projectDir, async () => {
    const state = await getState(projectDir);
    const updated = addSession(state, session);
    await saveState(projectDir, updated);
    return updated;
  });
}

export async function updateSessionInState(
  projectDir: string,
  sessionId: string,
  update: Partial<SessionAgent>,
): Promise<ConductorState> {
  return withStateLock(projectDir, async () => {
    const state = await getState(projectDir);
    const updated = updateSession(state, sessionId, update);
    await saveState(projectDir, updated);
    return updated;
  });
}

export async function removeSessionFromState(
  projectDir: string,
  sessionId: string,
): Promise<ConductorState> {
  return withStateLock(projectDir, async () => {
    const state = await getState(projectDir);
    const updated: ConductorState = {
      ...state,
      sessions: state.sessions.filter((s) => s.id !== sessionId),
    };
    await saveState(projectDir, updated);
    return updated;
  });
}

export async function addTaskLoopToState(
  projectDir: string,
  loop: TaskLoop,
): Promise<ConductorState> {
  return withStateLock(projectDir, async () => {
    const state = await getState(projectDir);
    const updated = addTaskLoop(state, loop);
    await saveState(projectDir, updated);
    return updated;
  });
}

export async function removeTaskLoopFromState(
  projectDir: string,
  taskId: number,
): Promise<ConductorState> {
  return withStateLock(projectDir, async () => {
    const state = await getState(projectDir);
    const updated = removeTaskLoop(state, taskId);
    await saveState(projectDir, updated);
    return updated;
  });
}

export async function updateTaskLoopInState(
  projectDir: string,
  taskId: number,
  update: Partial<TaskLoop>,
): Promise<ConductorState> {
  return withStateLock(projectDir, async () => {
    const state = await getState(projectDir);
    const updated = updateTaskLoop(state, taskId, update);
    await saveState(projectDir, updated);
    return updated;
  });
}

export async function addVerifyFixLoopToState(
  projectDir: string,
  loop: VerifyFixLoop,
): Promise<ConductorState> {
  return withStateLock(projectDir, async () => {
    const state = await getState(projectDir);
    const updated = addVerifyFixLoop(state, loop);
    await saveState(projectDir, updated);
    return updated;
  });
}

export async function updateVerifyFixLoopInState(
  projectDir: string,
  loopId: string,
  update: Partial<VerifyFixLoop>,
): Promise<ConductorState> {
  return withStateLock(projectDir, async () => {
    const state = await getState(projectDir);
    const updated = updateVerifyFixLoop(state, loopId, update);
    await saveState(projectDir, updated);
    return updated;
  });
}

export async function addUserPlanToState(
  projectDir: string,
  plan: UserPlan,
): Promise<ConductorState> {
  return withStateLock(projectDir, async () => {
    const state = await getState(projectDir);
    const updated = addUserPlan(state, plan);
    await saveState(projectDir, updated);
    return updated;
  });
}

export async function updateUserPlanInState(
  projectDir: string,
  planId: string,
  update: Partial<UserPlan>,
): Promise<ConductorState> {
  return withStateLock(projectDir, async () => {
    const state = await getState(projectDir);
    const updated = updateUserPlan(state, planId, update);
    await saveState(projectDir, updated);
    return updated;
  });
}

export { findVerifyFixLoopByVerifier, findVerifyFixLoopByFixer };
