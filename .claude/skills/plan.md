---
name: plan
description: "Create implementation plan before writing code"
---

Create comprehensive implementation plan. DO NOT write code until user confirms.

STEP 1 RESTATE: Restate the requirement in clear terms. What exactly needs to be built or changed.

STEP 2 EXPLORE: Use Glob and Grep to find all related files. Read files to understand current implementation. Map dependencies. List all files that will be affected.

STEP 3 IDENTIFY RISKS:
- Dependencies that might break
- External service integrations affected
- Database migrations needed
- Files that need coordinated changes
- Potential edge cases

STEP 4 CREATE PHASES: Break implementation into sequential phases. Each phase should be independently testable. Typical structure:
- Schema/type changes first
- Backend service changes
- API route changes
- Frontend changes
- Tests

STEP 5 LIST FILES: For each phase, list exact files to create, modify, or delete. Include what changes in each file.

STEP 6 PRESENT: Present plan clearly. Ask user to confirm before proceeding.

WAIT FOR CONFIRMATION: Do not proceed until user explicitly approves. If user wants changes, revise plan.

OUTPUT: Dense plan format. No verbose explanations. Just phases, files, actions.
