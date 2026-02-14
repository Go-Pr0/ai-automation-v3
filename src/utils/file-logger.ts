import { appendFileSync, mkdirSync } from "node:fs";
import path from "node:path";

let logFilePath: string | null = null;

function getLogPath(): string | null {
  if (logFilePath) return logFilePath;
  const projectDir = process.env.CONDUCTOR_PROJECT_DIR;
  if (!projectDir) return null;
  const logDir = path.join(projectDir, ".ai", "logs");
  try { mkdirSync(logDir, { recursive: true }); } catch { /* best-effort */ }
  logFilePath = path.join(logDir, "conductor.log");
  return logFilePath;
}

export function initFileLogger(projectDir: string): void {
  const logDir = path.join(projectDir, ".ai", "logs");
  try { mkdirSync(logDir, { recursive: true }); } catch { /* best-effort */ }
  logFilePath = path.join(logDir, "conductor.log");
}

export function clog(source: string, message: string): void {
  const p = getLogPath();
  if (!p) return;
  const ts = new Date().toISOString();
  try {
    appendFileSync(p, `${ts} [${source}] ${message}\n`);
  } catch { /* never crash on logging */ }
}

export function clogError(source: string, message: string, err?: unknown): void {
  const p = getLogPath();
  if (!p) return;
  const ts = new Date().toISOString();
  const errDetail = err instanceof Error
    ? `${err.message}\n  Stack: ${err.stack}`
    : err !== undefined ? String(err) : "";
  const line = errDetail
    ? `${ts} [${source}] ERROR: ${message} — ${errDetail}\n`
    : `${ts} [${source}] ERROR: ${message}\n`;
  try {
    appendFileSync(p, line);
  } catch { /* never crash on logging */ }
}
