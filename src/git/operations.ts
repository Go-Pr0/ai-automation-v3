import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { worktreesDir } from "../config.js";
import { clog, clogError } from "../utils/file-logger.js";

function exec(cmd: string, cwd?: string): string {
  return execSync(cmd, { cwd, encoding: "utf-8", stdio: ["pipe", "pipe", "pipe"] }).trim();
}

function isGitRepo(projectDir: string): boolean {
  try {
    exec("git rev-parse --git-dir", projectDir);
    return true;
  } catch {
    return false;
  }
}

export function ensureGitRepo(projectDir: string): void {
  const isRepo = isGitRepo(projectDir);
  clog("git:ensureGitRepo", `projectDir=${projectDir} isRepo=${isRepo}`);
  if (!isRepo) {
    exec("git init", projectDir);
    clog("git:ensureGitRepo", `initialized new git repo`);
  }
}

function hasCommits(projectDir: string): boolean {
  try {
    exec("git rev-parse HEAD", projectDir);
    return true;
  } catch {
    return false;
  }
}

function ensureGitIgnore(projectDir: string): void {
  const gitignorePath = path.join(projectDir, ".gitignore");
  if (fs.existsSync(gitignorePath)) return;

  const content = [
    "# Conductor metadata — not project files",
    ".ai/*",
    "!.ai/plans/",
    ".mcp.json",
    ".claude/",
    ".worktrees/",
    "",
  ].join("\n");
  fs.writeFileSync(gitignorePath, content);
  clog("git:ensureGitIgnore", `created .gitignore in ${projectDir}`);
}

export function ensureInitialCommit(projectDir: string): void {
  const has = hasCommits(projectDir);
  clog("git:ensureInitialCommit", `hasCommits=${has}`);
  if (!has) {
    ensureGitIgnore(projectDir);
    exec("git add -A", projectDir);
    exec('git commit -m "initial commit" --allow-empty', projectDir);
    exec("git branch -M main", projectDir);
    clog("git:ensureInitialCommit", `created initial commit on branch main`);
  }
}

export function commitWorktree(taskId: string, message: string, projectDir: string): void {
  const wtPath = path.join(worktreesDir(projectDir), taskId);
  clog("git:commitWorktree", `taskId=${taskId} message="${message}" path=${wtPath}`);

  exec("git add -A", wtPath);

  try {
    exec(`git commit -m ${JSON.stringify(message)}`, wtPath);
    clog("git:commitWorktree", `committed`);
  } catch {
    clog("git:commitWorktree", `nothing to commit`);
  }
}

function getCurrentBranch(projectDir: string): string {
  try {
    return exec("git branch --show-current", projectDir);
  } catch {
    return "";
  }
}

function ensureOnMainBranch(projectDir: string): void {
  const current = getCurrentBranch(projectDir);
  if (current === "main") return;

  clog("git:ensureOnMainBranch", `current branch is "${current}", switching to main`);

  let stashed = false;
  try {
    const stashOut = exec("git stash --include-untracked", projectDir);
    stashed = !stashOut.includes("No local changes");
    if (stashed) clog("git:ensureOnMainBranch", `stashed dirty changes`);
  } catch {
    // Nothing to stash
  }

  exec("git checkout main", projectDir);
  clog("git:ensureOnMainBranch", `checked out main`);

  if (stashed) {
    try {
      exec("git stash pop", projectDir);
      clog("git:ensureOnMainBranch", `restored stashed changes`);
    } catch {
      clog("git:ensureOnMainBranch", `stash pop had conflicts, dropping stash`);
      try { exec("git checkout -- .", projectDir); } catch { /* ignore */ }
      try { exec("git stash drop", projectDir); } catch { /* ignore */ }
    }
  }
}

function commitMainState(projectDir: string): void {
  exec("git add -A", projectDir);
  try {
    exec('git commit -m "pre-merge: commit working directory state"', projectDir);
    clog("git:commitMainState", "committed working directory state before merge");
  } catch {
    clog("git:commitMainState", "nothing to commit");
  }
}

export function mergeWorktree(
  taskId: string,
  projectDir: string,
): { success: boolean; conflicts: string[]; mergeSha?: string } {
  const branch = `conductor/${taskId}`;

  ensureOnMainBranch(projectDir);
  commitMainState(projectDir);

  clog("git:mergeWorktree", `merging branch=${branch} into main (current=${getCurrentBranch(projectDir)})`);

  try {
    exec(`git merge ${branch} --no-edit`, projectDir);
    const mergeSha = exec("git rev-parse HEAD", projectDir);
    clog("git:mergeWorktree", `merge successful, sha=${mergeSha}`);
    return { success: true, conflicts: [], mergeSha };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const conflicts = extractConflicts(projectDir);

    if (conflicts.length > 0) {
      clog("git:mergeWorktree", `merge conflicts: ${conflicts.join(", ")}`);
      return { success: false, conflicts };
    }

    clogError("git:mergeWorktree", `merge failed`, err);
    return { success: false, conflicts: [message] };
  }
}

export function getHeadSha(projectDir: string): string {
  return exec("git rev-parse HEAD", projectDir);
}

export function revertMergeCommits(shas: string[], projectDir: string): { success: boolean; error?: string } {
  if (shas.length === 0) return { success: true };

  const reversed = [...shas].reverse();
  clog("git:revertMergeCommits", `reverting ${reversed.length} commits: ${reversed.join(", ")}`);

  for (const sha of reversed) {
    try {
      exec(`git revert ${sha} --no-edit -m 1`, projectDir);
      clog("git:revertMergeCommits", `reverted ${sha}`);
    } catch (err) {
      clogError("git:revertMergeCommits", `revert failed for ${sha}, aborting and trying batch`, err);
      try {
        exec("git revert --abort", projectDir);
      } catch { /* may not be in revert state */ }

      try {
        const oldest = reversed[reversed.length - 1];
        exec(`git revert ${oldest}..${reversed[0]} --no-edit -m 1`, projectDir);
        clog("git:revertMergeCommits", `batch revert succeeded`);
        return { success: true };
      } catch (batchErr) {
        try { exec("git revert --abort", projectDir); } catch { /* ignore */ }
        const message = batchErr instanceof Error ? batchErr.message : String(batchErr);
        clogError("git:revertMergeCommits", `batch revert also failed`, batchErr);
        return { success: false, error: `Revert failed: ${message}` };
      }
    }
  }

  return { success: true };
}

export function completeMergeCommit(projectDir: string): void {
  clog("git:completeMergeCommit", `completing merge commit`);
  exec("git commit --no-edit", projectDir);
}

export function abortMerge(projectDir: string): void {
  clog("git:abortMerge", `aborting merge`);
  try {
    exec("git merge --abort", projectDir);
  } catch {
    clog("git:abortMerge", `not in merge state`);
  }
}

function extractConflicts(projectDir: string): string[] {
  try {
    const output = exec("git diff --name-only --diff-filter=U", projectDir);
    return output.split("\n").filter(Boolean);
  } catch {
    return [];
  }
}

export function getChangedFilesFromMerge(
  mergeSha: string,
  projectDir: string,
): { files: string[]; stats: string } {
  try {
    const files = exec(`git diff --name-only ${mergeSha}^1 ${mergeSha}`, projectDir)
      .split("\n")
      .filter(Boolean);

    const stats = exec(`git diff --stat ${mergeSha}^1 ${mergeSha}`, projectDir);

    return { files, stats };
  } catch (err) {
    clogError("git:getChangedFilesFromMerge", `failed to get changed files`, err);
    return { files: [], stats: "" };
  }
}

export function getDiffForFiles(
  mergeSha: string,
  files: string[],
  projectDir: string,
  maxLinesPerFile: number = 100,
): Map<string, string> {
  const diffs = new Map<string, string>();

  for (const file of files) {
    try {
      const diff = exec(`git diff ${mergeSha}^1 ${mergeSha} -- ${JSON.stringify(file)}`, projectDir);
      const lines = diff.split("\n");
      if (lines.length > maxLinesPerFile) {
        diffs.set(file, lines.slice(0, maxLinesPerFile).join("\n") + `\n... (truncated, ${lines.length - maxLinesPerFile} more lines)`);
      } else {
        diffs.set(file, diff);
      }
    } catch {
      diffs.set(file, "(failed to get diff)");
    }
  }

  return diffs;
}
