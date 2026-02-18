export type SessionRole = "meta" | "project-planner" | "planner" | "worker" | "verifier" | "fixer" | "quick-fix" | "debug" | "user-planner";

export type SessionStatus = "running" | "blocked" | "done" | "merging" | "failed" | "merged" | "history";

export interface RuntimeConfig {
  projectDir: string;
  role: SessionRole;
  sessionId: string | null;
}

export interface SessionAgent {
  id: string;
  sessionId: string;
  role: SessionRole;
  model: string;
  status: SessionStatus;
  taskDescription: string;
  tmuxPaneId: string;
  worktreePath: string | null;
  branch: string | null;
  taskId: number | null;
  startedAt: string;
  finishedAt: string | null;
  error: string | null;
}

export type TaskStatus = "pending" | "active" | "completed" | "failed" | "skipped";

export interface Task {
  id: number;
  title: string;
  description: string;
  status: TaskStatus;
  completionNotes: string | null;
  planPath: string | null;
  workerNotes: string | null;
}

export interface TaskList {
  goal: string;
  tasks: Task[];
  createdAt: string;
  updatedAt: string;
}

export type TaskLoopStatus = "planning" | "implementing" | "verifying" | "fixing" | "completed" | "failed";

export interface TaskLoop {
  taskId: number;
  status: TaskLoopStatus;
  plannerId: string | null;
  workerId: string | null;
  verifyFixLoopId: string | null;
  createdAt: string;
  completedAt: string | null;
  error: string | null;
  userPlanId: string | null;
  userPlanPath: string | null;
  userPlanTitle: string | null;
}

export type VerifyFixLoopStatus = "verifying" | "fixing" | "success" | "escalated" | "failed";

export interface VerifyFixIteration {
  number: number;
  verifierId: string;
  issuesPath: string | null;
  fixerId: string | null;
  fixerMergeSha: string | null;
  fixerSummary: string | null;
}

export interface VerifyFixLoop {
  id: string;
  taskId: number;
  planPath: string;
  taskTitle: string;
  taskDescription: string;
  status: VerifyFixLoopStatus;
  currentIteration: number;
  maxIterations: number;
  iterations: VerifyFixIteration[];
  preLoopSha: string;
  createdAt: string;
  completedAt: string | null;
}

export type UserPlanStatus = "completed" | "implementing" | "implemented";

export interface UserPlan {
  id: string;
  title: string;
  planPath: string;
  status: UserPlanStatus;
  createdAt: string;
  implementedAt: string | null;
}

export interface ConductorState {
  sessions: SessionAgent[];
  taskLoops: TaskLoop[];
  verifyFixLoops: VerifyFixLoop[];
  userPlans: UserPlan[];
  metaStatus: "idle" | "running";
  projectDir: string;
  createdAt: string;
  updatedAt: string;
}
