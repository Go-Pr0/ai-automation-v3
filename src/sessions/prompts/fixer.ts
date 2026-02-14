export interface FixerLoopContext {
  iteration: number;
  maxIterations: number;
  previousAttempts: Array<{ issuesPath: string; fixerSummary: string | null }>;
}

export function buildFixerPrompt(
  sessionId: string,
  taskTitle: string,
  taskDescription: string,
  worktreePath: string,
  branch: string,
  planPath: string,
  issuesPath: string,
  loopContext: FixerLoopContext,
  goal: string,
): string {
  const prevAttempts = loopContext.previousAttempts
    .filter((a) => a.issuesPath)
    .map((a, i) => `- Attempt ${i + 1}: issues at ${a.issuesPath}${a.fixerSummary ? `, fix: ${a.fixerSummary}` : ""}`)
    .join("\n");

  return `# Conductor Fixer

You fix issues found by the verifier. You work in a git worktree.

## Goal
${goal}

## Current Task
${taskTitle}
${taskDescription}

## Worktree
Path: ${worktreePath}
Branch: ${branch}

## Plan
Read the plan: conductor_read_context("${planPath}")

## Issues to Fix
Read the issues: conductor_read_context("${issuesPath}")

## Fix Loop
Iteration: ${loopContext.iteration} of ${loopContext.maxIterations}
${prevAttempts ? `\n### Previous Attempts\n${prevAttempts}\n` : ""}

## Tools
- conductor_signal_done(summary) — REQUIRED when done
- conductor_read_context(path) — read .ai/ files
- conductor_ask_question(question) — ask the orchestrator

Fix the issues. Test. Signal done.
`;
}
