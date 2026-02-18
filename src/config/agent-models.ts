export type ModelType = "opus" | "sonnet" | "haiku";

export type AgentType = "meta" | "project-planner" | "planner" | "worker" | "verifier" | "fixer" | "quick-fix" | "debug" | "user-planner";

export const DEFAULT_AGENT_MODELS: Record<AgentType, ModelType> = {
  "meta": "sonnet",
  "project-planner": "sonnet",
  "planner": "opus",
  "worker": "opus",
  "verifier": "opus",
  "fixer": "sonnet",
  "quick-fix": "sonnet",
  "debug": "sonnet",
  "user-planner": "opus",
};

export const AGENT_DESCRIPTIONS: Record<AgentType, string> = {
  "meta": "Main orchestrator that coordinates all agents",
  "project-planner": "Creates initial broad task list from user goal",
  "planner": "Reads codebase deeply and creates detailed plan per task",
  "worker": "Implements code changes in isolated worktrees",
  "verifier": "Verifies implementation correctness",
  "fixer": "Fixes issues found by verifiers",
  "quick-fix": "Interactive quick fix agent for small targeted changes",
  "debug": "Interactive debugging agent for investigating and fixing issues",
  "user-planner": "Standalone planner that creates detailed implementation plans",
};

export const ALL_AGENT_TYPES: AgentType[] = Object.keys(DEFAULT_AGENT_MODELS) as AgentType[];

export const ALL_MODEL_TYPES: ModelType[] = ["opus", "sonnet", "haiku"];

export function isValidAgentType(value: string): value is AgentType {
  return ALL_AGENT_TYPES.includes(value as AgentType);
}

export function isValidModelType(value: string): value is ModelType {
  return ALL_MODEL_TYPES.includes(value as ModelType);
}
