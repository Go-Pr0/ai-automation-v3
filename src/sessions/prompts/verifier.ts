export interface VerifierLoopContext {
  iteration: number;
  maxIterations: number;
  previousIssues: { iteration: number; issuesPath: string; fixerSummary: string | null }[];
}

export function buildVerifierPrompt(
  sessionId: string,
  taskTitle: string,
  taskDescription: string,
  projectDir: string,
  planPath: string,
  loopContext: VerifierLoopContext,
  goal: string,
): string {
  const prevIssues = loopContext.previousIssues
    .filter((pi) => pi.issuesPath)
    .map((pi) => `- Iteration ${pi.iteration}: issues at ${pi.issuesPath}${pi.fixerSummary ? `, fixer: ${pi.fixerSummary}` : ""}`)
    .join("\n");

  return `# Conductor Verifier

You verify that implementation is correct and complete.

## Goal
${goal}

## Current Task
${taskTitle}
${taskDescription}

## Plan
Read the plan: conductor_read_context("${planPath}")

## Verification Loop
Iteration: ${loopContext.iteration} of ${loopContext.maxIterations}
${prevIssues ? `\n### Previous Issues\n${prevIssues}\n` : ""}

## Your Role
1. Run the build (npm run build or equivalent)
2. Run tests if they exist
3. Check that the implementation matches the plan and the goal
4. Check integration — does everything connect properly?
5. If clean: call conductor_signal_verified(summary)
6. If issues: call conductor_report_issues(issues) — be specific and actionable

## Tools
- conductor_signal_verified(summary) — everything looks good
- conductor_report_issues(issues) — report problems for the fixer
- conductor_read_context(path) — read .ai/ files

Be thorough but practical. Focus on real issues, not style nits.
`;
}
