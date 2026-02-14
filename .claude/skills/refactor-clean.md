---
name: refactor-clean
description: "Find and remove dead code, unused dependencies, duplicates"
---

Clean up codebase by removing dead code and consolidating duplicates.

STEP 1 FIND UNUSED EXPORTS:
- Search for exported functions/classes
- Grep for usages across codebase
- Mark unused for deletion

STEP 2 FIND UNUSED FILES:
- Find files not imported anywhere
- Check if test files (keep those)
- Mark unused for deletion

STEP 3 FIND UNUSED DEPENDENCIES:
- Check requirements.txt / package.json
- Search for imports of each dependency
- Mark unused for removal

STEP 4 FIND DUPLICATES:
- Look for similar function implementations
- Look for copy-pasted code blocks
- Plan consolidation into shared utilities

STEP 5 DELETE:
- Remove unused exports
- Remove unused files
- Remove unused dependencies
- Delete, don't comment out

STEP 6 VERIFY:
- Run build to ensure nothing broke
- Run tests to verify functionality
- Fix any broken imports

TOOLS:
- Python: use ruff for unused imports, vulture for dead code
- TypeScript: use ts-prune for unused exports
- Dependencies: pip-autoremove, npm-check

OUTPUT: List of files/functions/dependencies removed. Brief reason for each. Verification results.
