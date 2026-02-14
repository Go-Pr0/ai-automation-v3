---
name: build-fix
description: "Fix build and type errors with minimal changes"
---

Fix build/type errors quickly with minimal code changes.

PRINCIPLE: Only fix the error. No refactoring. No improvements. No architectural changes. Smallest possible diff.

STEP 1: Run the build command (npm run build, pytest, tsc --noEmit, etc.) and capture errors.

STEP 2: Parse each error. Identify file, line, error type.

STEP 3: For each error, apply minimal fix:

COMMON PYTHON FIXES:
- Missing import: add import statement
- Type mismatch: adjust type hint or cast
- Missing attribute: check if renamed, update reference
- Undefined name: check if imported, add import
- Argument count: check function signature, fix call

COMMON TYPESCRIPT FIXES:
- Property does not exist: check interface, add property or fix access
- Type not assignable: narrow type or adjust interface
- Cannot find module: check path, fix import
- Missing return type: add explicit return type
- Null/undefined: add null check or optional chaining

STEP 4: After each fix, rerun build to verify. Continue until all errors resolved.

OUTPUT: List of files changed with one-line description of fix. No explanations.
