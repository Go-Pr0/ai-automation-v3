import { z } from "zod";
import path from "node:path";
import crypto from "node:crypto";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { addUserPlanToState } from "./state-manager.js";
import { readText, exists, writeText, ensureDir } from "../utils/fs.js";
import { completeSession } from "../sessions/completion.js";
import { textResult, errorResult, notifyMeta, normalizeAiPath } from "./shared.js";
import { mcpLog } from "./logger.js";

export function registerUserPlannerTools(server: McpServer, projectDir: string, sessionId: string): void {

  server.tool(
    "conductor_user_plan_submit",
    "Save the approved plan to .ai/user-plans/. Call this when the user approves the plan.",
    {
      plan: z.string().describe("The full plan content in markdown."),
      title: z.string().describe("Short title for the plan (used in menu)."),
    },
    async ({ plan, title }) => {
      try {
        const planId = crypto.randomBytes(4).toString("hex");
        const plansDir = path.join(projectDir, ".ai", "user-plans");
        await ensureDir(plansDir);

        const planPath = path.join(plansDir, `${planId}.md`);
        await writeText(planPath, plan);

        await addUserPlanToState(projectDir, {
          id: planId,
          title,
          planPath: `.ai/user-plans/${planId}.md`,
          status: "completed",
          createdAt: new Date().toISOString(),
          implementedAt: null,
        });

        notifyMeta(projectDir, `[Planner] Plan saved: "${title}" → .ai/user-plans/${planId}.md`);

        setTimeout(() => {
          completeSession(sessionId, projectDir).catch((err) => {
            mcpLog(`[mcp] Delayed cleanup error for ${sessionId}: ${err}`);
          });
        }, 5000);

        return textResult({ done: true, planId, planPath: `.ai/user-plans/${planId}.md` });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return errorResult(`Failed to save plan: ${message}`);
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

  server.tool(
    "conductor_ask_question",
    "Ask the orchestrator a question.",
    { question: z.string().describe("Your question") },
    async ({ question }) => {
      notifyMeta(projectDir, `[Question from planner ${sessionId}] ${question}`);
      return textResult("Question sent. Continue working.");
    },
  );
}
