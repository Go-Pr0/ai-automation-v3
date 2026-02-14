export function buildMergerTaskPrompt(
  sessionId: string,
  conflicts: string[],
  subtaskContext: string | null,
): string {
  const conflictList = conflicts.map((f) => `- ${f}`).join("\n");
  const contextSection = subtaskContext
    ? `## Task Context\n${subtaskContext}`
    : "## Task Context\nNo subtask context available. Examine the changes directly.";

  return `Resolve merge conflicts between branch conductor/${sessionId} and main.

## Conflicting Files
${conflictList}

${contextSection}

## Steps
1. Run: git status
2. For each conflicting file:
   - Read the file (find <<<<<<< and >>>>>>> markers)
   - Understand both sides' intent
   - Edit to resolve, preserving both sides where possible
   - Run: git add <file>
3. Do NOT commit. Just resolve and stage all files.

## Rules
- Preserve functionality from both sides
- Don't delete one side unless clearly superseded
- When in doubt, keep both and refactor to merge cleanly
- Read the final file to verify the resolution makes sense`;
}
