import path from "node:path";
import { getState, addVerifyFixLoopToState } from "../mcp/state-manager.js";
import { withStateLock, loadState, createInitialState, updateVerifyFixLoop, findVerifyFixLoopByVerifier, findVerifyFixLoopByFixer, saveState } from "../state/tracker.js";
import { startSession, generateSessionId } from "./fork.js";
import { createWorktree, initWorktreeAiDirs } from "../git/worktree.js";
import { buildVerifierPrompt } from "./prompts/verifier.js";
import { buildFixerPrompt } from "./prompts/fixer.js";
import { getHeadSha, revertMergeCommits } from "../git/operations.js";
import { issuesDir } from "../config.js";
import { notifyMeta } from "../mcp/shared.js";
import { mcpLog } from "../mcp/logger.js";
import { completeSession } from "./completion.js";
import { ensureDir, writeText } from "../utils/fs.js";
import { clog, clogError } from "../utils/file-logger.js";
import { getModelForAgent } from "../config/settings.js";
import { progressAfterVerifySuccess, progressAfterVerifyFailed } from "./loop.js";
import type { VerifyFixLoop, VerifyFixIteration } from "../types.js";

export async function startVerifyFixLoop(
  taskId: number,
  planPath: string,
  taskTitle: string,
  taskDescription: string,
  goal: string,
  projectDir: string,
  maxIterations: number = 3,
): Promise<VerifyFixLoop> {
  const preLoopSha = getHeadSha(projectDir);
  const loopId = generateSessionId(`vf-loop-task-${taskId}`);
  const verifierId = generateSessionId("verifier");

  const iteration: VerifyFixIteration = {
    number: 0,
    verifierId,
    issuesPath: null,
    fixerId: null,
    fixerMergeSha: null,
    fixerSummary: null,
  };

  const loop: VerifyFixLoop = {
    id: loopId,
    taskId,
    planPath,
    taskTitle,
    taskDescription,
    status: "verifying",
    currentIteration: 0,
    maxIterations,
    iterations: [iteration],
    preLoopSha,
    createdAt: new Date().toISOString(),
    completedAt: null,
  };

  await addVerifyFixLoopToState(projectDir, loop);

  const prompt = buildVerifierPrompt(
    verifierId,
    taskTitle,
    taskDescription,
    projectDir,
    planPath,
    { iteration: 0, maxIterations, previousIssues: [] },
    goal,
  );
  const verifierModel = await getModelForAgent(projectDir, "verifier");

  await startSession({
    id: verifierId,
    role: "verifier",
    model: verifierModel,
    taskDescription: `[Verifier] ${taskDescription}`,
    projectDir,
    appendSystemPrompt: prompt,
    cwd: projectDir,
    taskId,
  });

  mcpLog(`[vf-loop] Started verify-fix loop ${loopId} for task ${taskId}, verifier=${verifierId}`);
  return loop;
}

export async function progressAfterIssuesReported(
  verifierId: string,
  issuesPath: string,
  projectDir: string,
): Promise<void> {
  const check = await withStateLock(projectDir, async () => {
    const state = await loadState(projectDir) ?? createInitialState(projectDir);
    const loop = findVerifyFixLoopByVerifier(state, verifierId);
    if (!loop) return null;
    if (loop.status !== "verifying") return { action: "already_progressed" as const };

    const updatedIterations = loop.iterations.map((it) =>
      it.verifierId === verifierId ? { ...it, issuesPath } : it,
    );

    if (loop.currentIteration < loop.maxIterations) {
      const fixerId = generateSessionId("fixer");
      const updatedIterationsWithFixer = updatedIterations.map((it) =>
        it.verifierId === verifierId ? { ...it, fixerId } : it,
      );

      const updated = updateVerifyFixLoop(state, loop.id, {
        status: "fixing",
        iterations: updatedIterationsWithFixer,
      });
      await saveState(projectDir, updated);

      return {
        action: "spawn_fixer" as const,
        loopId: loop.id,
        fixerId,
        planPath: loop.planPath,
        taskTitle: loop.taskTitle,
        taskDescription: loop.taskDescription,
        taskId: loop.taskId,
        iteration: loop.currentIteration,
        maxIterations: loop.maxIterations,
        previousIssues: loop.iterations.map((it) => ({
          iteration: it.number,
          issuesPath: it.issuesPath ?? "",
          fixerSummary: it.fixerSummary,
        })),
      };
    } else {
      const updated = updateVerifyFixLoop(state, loop.id, {
        iterations: updatedIterations,
      });
      await saveState(projectDir, updated);

      return {
        action: "escalate" as const,
        loopId: loop.id,
        taskId: loop.taskId,
        iterations: updatedIterations,
        preLoopSha: loop.preLoopSha,
        taskDescription: loop.taskDescription,
      };
    }
  });

  if (check === null || check.action === "already_progressed") return;

  if (check.action === "spawn_fixer") {
    try {
      const { readTaskList } = await import("../tasks/manager.js");
      const taskList = await readTaskList(projectDir);
      const goal = taskList?.goal ?? check.taskTitle;

      const worktree = createWorktree(check.fixerId, projectDir);
      await initWorktreeAiDirs(worktree.path);
      const fixerModel = await getModelForAgent(projectDir, "fixer");

      const prompt = buildFixerPrompt(
        check.fixerId,
        check.taskTitle,
        check.taskDescription,
        worktree.path,
        worktree.branch,
        check.planPath,
        issuesPath,
        {
          iteration: check.iteration,
          maxIterations: check.maxIterations,
          previousAttempts: check.previousIssues.filter((pi) => pi.issuesPath).map((pi) => ({
            issuesPath: pi.issuesPath,
            fixerSummary: pi.fixerSummary,
          })),
        },
        goal,
      );

      await startSession({
        id: check.fixerId,
        role: "fixer",
        model: fixerModel,
        taskDescription: `[Fixer] ${check.taskDescription}`,
        projectDir,
        appendSystemPrompt: prompt,
        cwd: projectDir,
        taskId: check.taskId,
        worktreePath: worktree.path,
      });

      mcpLog(`[vf-loop] Spawned fixer ${check.fixerId} for loop ${check.loopId}, iteration ${check.iteration}`);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      clogError("vf-loop:progressAfterIssues", `Failed to spawn fixer`, err);
      await progressAfterVerifyFailed(check.taskId, `fixer spawn error: ${message}`, projectDir);
    }

    await completeSession(verifierId, projectDir);
  } else if (check.action === "escalate") {
    await escalateLoop(check.loopId, issuesPath, projectDir);
    await completeSession(verifierId, projectDir);
  }
}

export async function progressAfterFixerMerged(
  fixerId: string,
  mergeSha: string,
  fixerSummary: string,
  projectDir: string,
): Promise<void> {
  const check = await withStateLock(projectDir, async () => {
    const state = await loadState(projectDir) ?? createInitialState(projectDir);
    const loop = findVerifyFixLoopByFixer(state, fixerId);
    if (!loop) return null;
    if (loop.status !== "fixing") return { action: "already_progressed" as const };

    const updatedIterations = loop.iterations.map((it) =>
      it.fixerId === fixerId ? { ...it, fixerMergeSha: mergeSha, fixerSummary } : it,
    );

    const nextIteration = loop.currentIteration + 1;
    const nextVerifierId = generateSessionId("verifier");

    const newIteration: VerifyFixIteration = {
      number: nextIteration,
      verifierId: nextVerifierId,
      issuesPath: null,
      fixerId: null,
      fixerMergeSha: null,
      fixerSummary: null,
    };

    const updated = updateVerifyFixLoop(state, loop.id, {
      status: "verifying",
      currentIteration: nextIteration,
      iterations: [...updatedIterations, newIteration],
    });
    await saveState(projectDir, updated);

    return {
      action: "spawn_verifier" as const,
      loopId: loop.id,
      nextVerifierId,
      planPath: loop.planPath,
      taskTitle: loop.taskTitle,
      taskDescription: loop.taskDescription,
      taskId: loop.taskId,
      iteration: nextIteration,
      maxIterations: loop.maxIterations,
      previousIssues: [...updatedIterations, newIteration].filter((it) => it.issuesPath).map((it) => ({
        iteration: it.number,
        issuesPath: it.issuesPath!,
        fixerSummary: it.fixerSummary,
      })),
    };
  });

  if (check === null || check.action === "already_progressed") return;

  try {
    const { readTaskList } = await import("../tasks/manager.js");
    const taskList = await readTaskList(projectDir);
    const goal = taskList?.goal ?? check.taskTitle;

    const prompt = buildVerifierPrompt(
      check.nextVerifierId,
      check.taskTitle,
      check.taskDescription,
      projectDir,
      check.planPath,
      {
        iteration: check.iteration,
        maxIterations: check.maxIterations,
        previousIssues: check.previousIssues,
      },
      goal,
    );
    const verifierModel = await getModelForAgent(projectDir, "verifier");

    await startSession({
      id: check.nextVerifierId,
      role: "verifier",
      model: verifierModel,
      taskDescription: `[Verifier] ${check.taskDescription}`,
      projectDir,
      appendSystemPrompt: prompt,
      cwd: projectDir,
      taskId: check.taskId,
    });

    mcpLog(`[vf-loop] Spawned verifier ${check.nextVerifierId} for loop ${check.loopId}, iteration ${check.iteration}`);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    clogError("vf-loop:progressAfterFixerMerged", `Failed to spawn verifier`, err);
    await progressAfterVerifyFailed(check.taskId, `verifier spawn error: ${message}`, projectDir);
  }
}

export async function progressAfterVerified(
  verifierId: string,
  projectDir: string,
): Promise<void> {
  const check = await withStateLock(projectDir, async () => {
    const state = await loadState(projectDir) ?? createInitialState(projectDir);
    const loop = findVerifyFixLoopByVerifier(state, verifierId);
    if (!loop) return null;
    if (loop.status !== "verifying") return { action: "already_progressed" as const };

    const updated = updateVerifyFixLoop(state, loop.id, {
      status: "success",
      completedAt: new Date().toISOString(),
    });
    await saveState(projectDir, updated);

    return {
      action: "success" as const,
      loopId: loop.id,
      taskId: loop.taskId,
      iterationCount: loop.currentIteration,
    };
  });

  if (check === null || check.action === "already_progressed") return;

  await progressAfterVerifySuccess(check.taskId, projectDir);
  mcpLog(`[vf-loop] Loop ${check.loopId} succeeded after ${check.iterationCount} iterations`);

  // Kill verifier pane AFTER notifyMeta has been sent (progressAfterVerifySuccess calls notifyMeta).
  // completeSession kills this process tree, so nothing after it executes.
  await completeSession(verifierId, projectDir);
}

async function escalateLoop(
  loopId: string,
  finalIssuesPath: string,
  projectDir: string,
): Promise<void> {
  const state = await getState(projectDir);
  const loop = state.verifyFixLoops.find((l) => l.id === loopId);
  if (!loop) return;

  const fixerMergeShas = loop.iterations
    .filter((it) => it.fixerMergeSha)
    .map((it) => it.fixerMergeSha!);

  let revertStatus = "all fixer merges reverted";
  if (fixerMergeShas.length > 0) {
    const revertResult = revertMergeCommits(fixerMergeShas, projectDir);
    if (!revertResult.success) {
      revertStatus = `partial revert — ${revertResult.error}`;
      clogError("vf-loop:escalate", `Revert failed for loop ${loopId}`, revertResult.error);
    }
  } else {
    revertStatus = "no fixer merges to revert";
  }

  const dir = issuesDir(projectDir);
  await ensureDir(dir);
  const escalationPath = path.join(dir, `task-${loop.taskId}-escalation.md`);

  const iterationReports = loop.iterations.map((it) => {
    const lines = [`### Iteration ${it.number}`];
    if (it.issuesPath) lines.push(`- Issues: \`${it.issuesPath}\``);
    if (it.fixerSummary) lines.push(`- Fixer summary: ${it.fixerSummary}`);
    if (it.fixerMergeSha) lines.push(`- Fixer merge SHA: ${it.fixerMergeSha}`);
    if (!it.issuesPath && !it.fixerSummary) lines.push("- (no data)");
    return lines.join("\n");
  }).join("\n\n");

  const report = `# Escalation Report — Task ${loop.taskId}

## Summary
${loop.maxIterations} fix attempts failed. ${revertStatus}.

## Task
${loop.taskDescription}

## Iterations
${iterationReports}

## Final Issues
See: \`${finalIssuesPath}\`

## Pre-Loop SHA
\`${loop.preLoopSha}\`
`;

  await writeText(escalationPath, report);

  await withStateLock(projectDir, async () => {
    const freshState = await loadState(projectDir) ?? createInitialState(projectDir);
    const updated = updateVerifyFixLoop(freshState, loopId, {
      status: "escalated",
      completedAt: new Date().toISOString(),
    });
    await saveState(projectDir, updated);
  });

  await progressAfterVerifyFailed(loop.taskId, `Escalated after ${loop.maxIterations} fix attempts. Report: ${escalationPath}`, projectDir);
  mcpLog(`[vf-loop] Loop ${loopId} escalated. Report at ${escalationPath}`);
}
