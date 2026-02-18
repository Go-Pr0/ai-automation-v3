#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { readRuntimeConfig } from "../config.js";
import { registerMetaTools } from "./meta-tools.js";
import { registerProjectPlannerTools } from "./project-planner-tools.js";
import { registerPlannerTools } from "./planner-tools.js";
import { registerWorkerTools } from "./worker-tools.js";
import { registerVerifierTools } from "./verifier-tools.js";
import { registerQuickFixTools } from "./quick-fix-tools.js";
import { registerDebugTools } from "./debug-tools.js";
import { registerUserPlannerTools } from "./user-planner-tools.js";
import { mcpLog } from "./logger.js";
import { clog, clogError } from "../utils/file-logger.js";

const config = readRuntimeConfig();

mcpLog(`Starting MCP server — role: ${config.role}, project: ${config.projectDir}, sessionId: ${config.sessionId}`);
clog("mcp:server", `========== MCP SERVER START ==========`);
clog("mcp:server", `role=${config.role} projectDir=${config.projectDir} sessionId=${config.sessionId}`);

const server = new McpServer({
  name: "conductor",
  version: "3.0.0",
});

switch (config.role) {
  case "meta":
    registerMetaTools(server, config.projectDir);
    break;
  case "project-planner":
    if (!config.sessionId) throw new Error("CONDUCTOR_SESSION_ID required for project-planner");
    registerProjectPlannerTools(server, config.projectDir, config.sessionId);
    break;
  case "planner":
    if (!config.sessionId) throw new Error("CONDUCTOR_SESSION_ID required for planner");
    registerPlannerTools(server, config.projectDir, config.sessionId);
    break;
  case "worker":
  case "fixer":
    if (!config.sessionId) throw new Error("CONDUCTOR_SESSION_ID required for worker/fixer");
    registerWorkerTools(server, config.projectDir, config.sessionId);
    break;
  case "verifier":
    if (!config.sessionId) throw new Error("CONDUCTOR_SESSION_ID required for verifier");
    registerVerifierTools(server, config.projectDir, config.sessionId);
    break;
  case "quick-fix":
    if (!config.sessionId) throw new Error("CONDUCTOR_SESSION_ID required for quick-fix");
    registerQuickFixTools(server, config.projectDir, config.sessionId);
    break;
  case "debug":
    if (!config.sessionId) throw new Error("CONDUCTOR_SESSION_ID required for debug");
    registerDebugTools(server, config.projectDir, config.sessionId);
    break;
  case "user-planner":
    if (!config.sessionId) throw new Error("CONDUCTOR_SESSION_ID required for user-planner");
    registerUserPlannerTools(server, config.projectDir, config.sessionId);
    break;
  default:
    throw new Error(`Invalid CONDUCTOR_ROLE: "${config.role}"`);
}

const transport = new StdioServerTransport();

async function main(): Promise<void> {
  await server.connect(transport);
  mcpLog(`Server connected (role: ${config.role})`);
}

function shutdown(): void {
  mcpLog("Shutting down...");
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
process.on("uncaughtException", (err) => {
  clogError("mcp:server", `uncaughtException`, err);
  process.exit(1);
});
process.on("unhandledRejection", (reason) => {
  clogError("mcp:server", `unhandledRejection`, reason);
  process.exit(1);
});

main().catch((err) => {
  clogError("mcp:server", `fatal error`, err);
  process.exit(1);
});
