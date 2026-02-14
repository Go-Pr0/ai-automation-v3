import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import type { SessionRole, RuntimeConfig } from "./types.js";

export const CLAUDE_BIN = process.env.CONDUCTOR_CLAUDE_BIN ?? "claude";

export function getTmuxSession(projectDir: string): string {
  const hash = crypto.createHash("md5").update(projectDir).digest("hex").slice(0, 8);
  return `conductor-${hash}`;
}

export function readRuntimeConfig(): RuntimeConfig {
  const projectDir = path.resolve(process.env.CONDUCTOR_PROJECT_DIR ?? process.cwd());
  const role = (process.env.CONDUCTOR_ROLE ?? "meta") as SessionRole;
  const sessionId = process.env.CONDUCTOR_SESSION_ID ?? null;
  return { projectDir, role, sessionId };
}

export function aiDir(projectDir: string): string {
  return path.join(projectDir, ".ai");
}

export function specsDir(projectDir: string): string {
  return path.join(projectDir, ".ai", "specs");
}

export function logsDir(projectDir: string): string {
  return path.join(projectDir, ".ai", "logs");
}

export function stateFile(projectDir: string): string {
  return path.join(projectDir, ".ai", "state.json");
}

export function pipesDir(projectDir: string): string {
  return path.join(projectDir, ".ai", "pipes");
}

export function metaPipePath(projectDir: string): string {
  return path.join(projectDir, ".ai", "pipes", "meta.pipe");
}

export function mergePromptPath(sessionId: string, projectDir: string): string {
  return path.join(projectDir, ".ai", "specs", `${sessionId}-merge-prompt.md`);
}

export function plansDir(projectDir: string): string {
  return path.join(projectDir, ".ai", "plans");
}

export function worktreesDir(projectDir: string): string {
  return path.join(projectDir, ".worktrees");
}

export function issuesDir(projectDir: string): string {
  return path.join(projectDir, ".ai", "issues");
}

export const CONDUCTOR_DIST_DIR = path.dirname(fileURLToPath(import.meta.url));
