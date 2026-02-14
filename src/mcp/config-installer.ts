import path from "node:path";
import os from "node:os";
import { CONDUCTOR_DIST_DIR } from "../config.js";
import { writeText, readJson, writeJson } from "../utils/fs.js";
import { clog, clogError } from "../utils/file-logger.js";

function buildMcpJson(): string {
  const mcpServerPath = path.resolve(CONDUCTOR_DIST_DIR, "mcp", "server.js");

  // CONDUCTOR_* env vars are set in each agent's launcher script (not here)
  // to avoid .mcp.json collisions when multiple agents share the same directory.
  const mcpServers: Record<string, unknown> = {
    conductor: { command: "node", args: [mcpServerPath] },
  };

  const json = JSON.stringify({ mcpServers }, null, 2);
  clog("config:buildMcpJson", `serverPath=${mcpServerPath}`);
  return json;
}

export async function installMcpConfig(targetDir: string): Promise<void> {
  const configPath = path.join(targetDir, ".mcp.json");
  const content = buildMcpJson();
  await writeText(configPath, content);
  clog("config:installMcpConfig", `installed to ${configPath}`);
}

export async function restoreNonConductorMcpServers(projectPath: string): Promise<void> {
  const claudeJsonPath = path.join(os.homedir(), ".claude.json");
  let config: Record<string, unknown>;
  try {
    config = await readJson<Record<string, unknown>>(claudeJsonPath);
  } catch {
    clog("config:restoreNonConductorMcpServers", `no ~/.claude.json found, skipping`);
    return;
  }

  const projects = config.projects as Record<string, Record<string, unknown>> | undefined;
  if (!projects || !projects[projectPath]) {
    clog("config:restoreNonConductorMcpServers", `no project entry for ${projectPath}, skipping`);
    return;
  }

  const { disabledMcpServers: _, ...restEntry } = projects[projectPath];
  const updatedProjects = Object.keys(restEntry).length === 0
    ? Object.fromEntries(Object.entries(projects).filter(([k]) => k !== projectPath))
    : { ...projects, [projectPath]: restEntry };
  const result = Object.keys(updatedProjects).length === 0
    ? Object.fromEntries(Object.entries(config).filter(([k]) => k !== "projects"))
    : { ...config, projects: updatedProjects };

  await writeJson(claudeJsonPath, result);
  clog("config:restoreNonConductorMcpServers", `restored ~/.claude.json for ${projectPath}`);
}

export async function disableNonConductorMcpServers(projectPath: string): Promise<void> {
  const claudeJsonPath = path.join(os.homedir(), ".claude.json");
  let config: Record<string, unknown>;
  try {
    config = await readJson<Record<string, unknown>>(claudeJsonPath);
  } catch (err) {
    clog("config:disableNonConductorMcpServers", `no ~/.claude.json found, skipping`);
    return;
  }

  const userServers = config.mcpServers as Record<string, unknown> | undefined;
  if (!userServers || Object.keys(userServers).length === 0) {
    clog("config:disableNonConductorMcpServers", `no user MCP servers to disable`);
    return;
  }

  const serverNames = Object.keys(userServers);
  clog("config:disableNonConductorMcpServers", `disabling servers for project ${projectPath}: [${serverNames.join(", ")}]`);

  const projects = (config.projects ?? {}) as Record<string, Record<string, unknown>>;
  const entry = projects[projectPath] ?? {};
  entry.disabledMcpServers = serverNames;
  projects[projectPath] = entry;
  config.projects = projects;

  await writeJson(claudeJsonPath, config);
  clog("config:disableNonConductorMcpServers", `updated ~/.claude.json`);
}
