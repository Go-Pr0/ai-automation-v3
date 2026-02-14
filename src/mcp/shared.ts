import path from "node:path";
import { sendKeysToPane, getMetaPaneTarget, sendToPipe } from "../terminal/tmux.js";
import { metaPipePath, aiDir } from "../config.js";
import { mcpLog } from "./logger.js";
import { clog, clogError } from "../utils/file-logger.js";

export function textResult(data: unknown): { content: { type: "text"; text: string }[] } {
  const text = typeof data === "string" ? data : JSON.stringify(data, null, 2);
  return {
    content: [{ type: "text" as const, text }],
  };
}

export function errorResult(message: string): { content: { type: "text"; text: string }[]; isError: true } {
  clog("mcp:shared", `errorResult: ${message}`);
  return {
    content: [{ type: "text" as const, text: message }],
    isError: true as const,
  };
}

export function normalizeAiPath(filePath: string, projectDir: string): { resolved: string; relative: string } | { error: string } {
  let relative: string;

  if (filePath.startsWith(".ai/")) {
    relative = filePath;
  } else if (path.isAbsolute(filePath)) {
    const aiMarker = "/.ai/";
    const idx = filePath.indexOf(aiMarker);
    if (idx === -1) {
      return { error: "Absolute path must contain /.ai/ directory." };
    }
    relative = ".ai/" + filePath.slice(idx + aiMarker.length);
  } else {
    return { error: "Path must start with .ai/ or be an absolute path containing /.ai/" };
  }

  const resolved = path.resolve(projectDir, relative);
  const aiRoot = path.resolve(aiDir(projectDir));
  if (!resolved.startsWith(aiRoot)) {
    return { error: "Path escapes .ai/ directory." };
  }

  return { resolved, relative };
}

export function notifyMeta(projectDir: string, message: string): void {
  const paneTarget = getMetaPaneTarget(projectDir);
  clog("mcp:shared", `notifyMeta: pane=${paneTarget} message=${message.slice(0, 200)}`);

  // Primary: tmux paste-buffer + send-keys Enter (fast, synchronous, never blocks
  // on pipe availability). The 0.15s Enter delay in sendKeysToPane prevents Ink's
  // React state batching from swallowing the input.
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      sendKeysToPane(paneTarget, message);
      clog("mcp:shared", `notifyMeta: sent via tmux (attempt ${attempt})`);
      return;
    } catch (err) {
      clogError("mcp:shared", `notifyMeta tmux attempt ${attempt} failed`, err);
    }
  }

  // Fallback: named pipe (only works when PTY wrapper is alive and listening)
  try {
    const pipePath = metaPipePath(projectDir);
    sendToPipe(pipePath, message);
    clog("mcp:shared", `notifyMeta: sent via pipe fallback`);
  } catch (err) {
    clogError("mcp:shared", `notifyMeta pipe fallback also failed`, err);
    mcpLog(`Failed to notify meta via both tmux and pipe`);
  }
}
