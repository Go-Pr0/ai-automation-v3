import path from "node:path";
import { ensureDir, exists, writeText } from "../../utils/fs.js";
import { AGENT_DEFINITIONS } from "./definitions.js";
import type { SessionRole } from "../../types.js";

const AGENTS_BY_ROLE: Record<SessionRole, string[]> = {
  meta: [],
  "project-planner": [],
  planner: ["file-explorer.md", "web-search.md"],
  worker: ["backend.md", "backend-lite.md", "frontend.md", "frontend-lite.md", "web-search.md", "bug-tracer.md"],
  verifier: ["bug-tracer.md"],
  fixer: ["backend.md", "backend-lite.md", "frontend.md", "frontend-lite.md", "web-search.md", "bug-tracer.md"],
  "quick-fix": [],
  "debug": ["bug-tracer.md", "file-explorer.md", "web-search.md"],
  "user-planner": ["file-explorer.md", "web-search.md"],
};

export async function installAgentDefinitions(
  targetPath: string,
  role: SessionRole,
): Promise<void> {
  const agentsDir = path.join(targetPath, ".claude", "agents");
  await ensureDir(agentsDir);

  const allowedAgents = AGENTS_BY_ROLE[role];
  if (!allowedAgents || allowedAgents.length === 0) return;

  const installs = Object.entries(AGENT_DEFINITIONS)
    .filter(([filename]) => allowedAgents.includes(filename))
    .map(async ([filename, content]) => {
      const filePath = path.join(agentsDir, filename);
      if (await exists(filePath)) return;
      await writeText(filePath, content);
    });

  await Promise.all(installs);
}
