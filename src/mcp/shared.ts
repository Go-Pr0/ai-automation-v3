import path from "node:path";
import { sendToPipe } from "../terminal/tmux.js";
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
  const pipePath = metaPipePath(projectDir);
  clog("mcp:shared", `notifyMeta: pipe=${pipePath} len=${message.length} message=${message.slice(0, 200)}`);

  try {
    sendToPipe(pipePath, message);
    clog("mcp:shared", `notifyMeta: sent via pipe`);
  } catch (err) {
    clogError("mcp:shared", `notifyMeta pipe failed`, err);
    mcpLog("Failed to notify meta via pipe");
  }
}
