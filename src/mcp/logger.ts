import { appendFileSync, mkdirSync } from "node:fs";
import path from "node:path";

const logDir = process.env.CONDUCTOR_PROJECT_DIR
  ? path.join(process.env.CONDUCTOR_PROJECT_DIR, ".ai", "logs")
  : null;

if (logDir) {
  try {
    mkdirSync(logDir, { recursive: true });
  } catch {
    // Best-effort
  }
}

export function mcpLog(message: string): void {
  if (!logDir) return;
  const line = `${new Date().toISOString()} ${message}\n`;
  try {
    appendFileSync(path.join(logDir, "mcp.log"), line);
  } catch {
    // Never write to stderr — that's the whole point
  }
}
