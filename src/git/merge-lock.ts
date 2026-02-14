import fs from "node:fs";
import path from "node:path";
import { aiDir } from "../config.js";

const LOCK_FILENAME = "merge.lock";
const LOCK_STALE_MS = 60_000; // 1 minute — merges should never take this long
const RETRY_INTERVAL_MS = 500;
const MAX_RETRIES = 40; // 20 seconds total

function lockPath(projectDir: string): string {
  return path.join(aiDir(projectDir), LOCK_FILENAME);
}

function isLockStale(filePath: string): boolean {
  try {
    const stat = fs.statSync(filePath);
    return Date.now() - stat.mtimeMs > LOCK_STALE_MS;
  } catch {
    return true;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function acquireMergeLock(projectDir: string): Promise<void> {
  const filePath = lockPath(projectDir);
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });

  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    try {
      // O_CREAT | O_EXCL — atomic create-if-not-exists
      const fd = fs.openSync(filePath, fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY);
      fs.writeSync(fd, `${process.pid}\n${new Date().toISOString()}\n`);
      fs.closeSync(fd);
      return;
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== "EEXIST") throw err;

      // Lock file exists — check if stale
      if (isLockStale(filePath)) {
        try {
          fs.unlinkSync(filePath);
        } catch {
          // Another process may have already removed it
        }
        continue;
      }

      await sleep(RETRY_INTERVAL_MS);
    }
  }

  throw new Error("Failed to acquire merge lock after 20 seconds — another merge may be stuck");
}

export function isMergeLockActive(projectDir: string): boolean {
  return fs.existsSync(lockPath(projectDir));
}

export function releaseMergeLock(projectDir: string): void {
  try {
    fs.unlinkSync(lockPath(projectDir));
  } catch {
    // Lock may already be gone
  }
}
