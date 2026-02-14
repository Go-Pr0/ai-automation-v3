import { execSync } from "node:child_process";
import path from "node:path";
import { worktreesDir } from "../config.js";
import { ensureDir } from "../utils/fs.js";
import { clog, clogError } from "../utils/file-logger.js";

function exec(cmd: string, cwd?: string): string {
  return execSync(cmd, { cwd, encoding: "utf-8", stdio: ["pipe", "pipe", "pipe"] }).trim();
}

export function createWorktree(
  taskId: string,
  projectDir: string,
  branch?: string,
): { path: string; branch: string } {
  const wtDir = worktreesDir(projectDir);
  const wtPath = path.join(wtDir, taskId);
  const branchName = branch ?? `conductor/${taskId}`;

  clog("git:createWorktree", `creating worktree: taskId=${taskId} path=${wtPath} branch=${branchName}`);
  execSync(`mkdir -p ${JSON.stringify(wtDir)}`, { encoding: "utf-8" });
  exec(`git worktree add ${JSON.stringify(wtPath)} -b ${branchName}`, projectDir);
  clog("git:createWorktree", `worktree created successfully`);

  return { path: wtPath, branch: branchName };
}

export function removeWorktree(taskId: string, projectDir: string): void {
  const wtPath = path.join(worktreesDir(projectDir), taskId);
  const branch = `conductor/${taskId}`;

  clog("git:removeWorktree", `removing worktree: taskId=${taskId} path=${wtPath}`);
  try {
    exec(`git worktree remove ${JSON.stringify(wtPath)} --force`, projectDir);
  } catch {
    clog("git:removeWorktree", `worktree already removed`);
  }

  try {
    exec(`git branch -D ${branch}`, projectDir);
  } catch {
    clog("git:removeWorktree", `branch already deleted`);
  }
}

export function removeAllWorktrees(projectDir: string): void {
  clog("git:removeAllWorktrees", `removing all worktrees from ${projectDir}`);
  try {
    const output = exec("git worktree list --porcelain", projectDir);
    const lines = output.split("\n");

    for (const line of lines) {
      if (line.startsWith("worktree ") && line.includes(".worktrees/")) {
        const wtPath = line.replace("worktree ", "");
        try {
          exec(`git worktree remove ${JSON.stringify(wtPath)} --force`, projectDir);
          clog("git:removeAllWorktrees", `removed: ${wtPath}`);
        } catch {
          clog("git:removeAllWorktrees", `failed to remove: ${wtPath}`);
        }
      }
    }
  } catch {
    clog("git:removeAllWorktrees", `no worktrees to remove`);
  }

  try {
    const branches = exec("git branch --list 'conductor/*'", projectDir);
    for (const branch of branches.split("\n").filter(Boolean)) {
      const name = branch.trim();
      try {
        exec(`git branch -D ${name}`, projectDir);
        clog("git:removeAllWorktrees", `deleted branch: ${name}`);
      } catch {
        // skip
      }
    }
  } catch {
    // no branches
  }
}

export async function initWorktreeAiDirs(worktreePath: string): Promise<void> {
  const ai = path.join(worktreePath, ".ai");
  await ensureDir(path.join(ai, "specs"));
}
