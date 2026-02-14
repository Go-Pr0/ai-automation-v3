import path from "node:path";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { issuesDir } from "../config.js";
import { updateSessionInState } from "./state-manager.js";
import { progressAfterIssuesReported, progressAfterVerified } from "../sessions/verify-fix-loop.js";
import { textResult, errorResult, normalizeAiPath } from "./shared.js";
import { mcpLog } from "./logger.js";
import { ensureDir, writeText, readText, exists } from "../utils/fs.js";

export function registerVerifierTools(server: McpServer, projectDir: string, sessionId: string): void {

  server.tool(
    "conductor_report_issues",
    "Report issues found during verification. A fixer will be spawned to address them.",
    {
      issues: z.string().describe("Detailed description of issues found. Be specific and actionable."),
    },
    async ({ issues }) => {
      try {
        const dir = issuesDir(projectDir);
        await ensureDir(dir);
        const issuesPath = path.join(dir, `${sessionId}-issues.md`);
        await writeText(issuesPath, issues);

        await updateSessionInState(projectDir, sessionId, { status: "done" });
        await progressAfterIssuesReported(sessionId, `.ai/issues/${sessionId}-issues.md`, projectDir);

        mcpLog(`[mcp] Verifier ${sessionId} reported issues`);
        return textResult("Issues reported. A fixer will be spawned. You're done.");
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return errorResult(`Failed to report issues: ${message}`);
      }
    },
  );

  server.tool(
    "conductor_signal_verified",
    "Signal that verification passed — everything looks good.",
    {
      summary: z.string().describe("Summary of what was verified and the result."),
    },
    async ({ summary }) => {
      try {
        await updateSessionInState(projectDir, sessionId, { status: "done" });
        await progressAfterVerified(sessionId, projectDir);

        mcpLog(`[mcp] Verifier ${sessionId} verified clean: ${summary}`);
        return textResult("Verified clean. Task will be marked complete. You're done.");
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return errorResult(`Failed to signal verified: ${message}`);
      }
    },
  );

  server.tool(
    "conductor_read_context",
    "Read a file from the .ai/ directory.",
    { path: z.string().describe("Path to read (e.g. .ai/plans/task-1-plan.md)") },
    async ({ path: filePath }) => {
      const normalized = normalizeAiPath(filePath, projectDir);
      if ("error" in normalized) return errorResult(normalized.error);
      if (!(await exists(normalized.resolved))) return errorResult(`File not found: ${filePath}`);
      const content = await readText(normalized.resolved);
      return textResult(content);
    },
  );
}
