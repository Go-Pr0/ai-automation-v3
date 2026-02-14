---
name: large-multi-agent
description: "Large-scale orchestration with iterative planning, dynamic research, and coordinated implementation"
---

Invoke /large-multi-agent for large refactors and complex multi-file features.

WORKFLOW SUMMARY:

PHASE 1: INITIAL UNDERSTANDING
- Ask clarifying questions via AskUserQuestion
- Understand scope, constraints, preferences
- Do NOT jump to research before understanding

PHASE 2: TARGETED RESEARCH
- Dynamic agent count (not fixed "5 agents")
- Research only areas relevant to this task
- Each agent gets specific search goals

PHASE 3: ITERATIVE PLAN DEVELOPMENT
- Ask questions about every decision point
- Present options with trade-offs
- Iterate until no ambiguity remains
- 2-4 questions at a time, follow up as needed

PHASE 4: FINALIZE PLAN
- Write to .claude/temp/implementation-plan.md
- Include parallelization analysis
- Include context passing requirements
- Get user approval before implementing

PHASE 5: STAGED IMPLEMENTATION
- PARALLEL: Only when zero dependency/conflict
- SEQUENTIAL: When dependencies exist, pass rich context
- Each agent MUST read related files before coding
- Reports go to .claude/temp/stage-N-impl-report.md

PHASE 6-8: VERIFICATION & CLEANUP
- Verify after stage groups complete
- Fix critical issues immediately
- Batch non-critical for cleanup
- Final verification before completion

PARALLELIZATION RULES:
- Parallel OK: Different file sets, no shared imports
- Sequential Required:
  - B uses code from A
  - B must follow patterns from A
  - Any merge conflict risk

KEY PRINCIPLES:
- Dynamic agent count based on actual needs
- Rich context in every agent prompt
- Agents read their own files first
- Zero backward compatibility
