---
name: code-review
description: "Security and quality review of uncommitted changes"
---

Review uncommitted changes for security and code quality issues.

STEP 1: Get changed files with git diff --name-only HEAD. If nothing changed, report and stop.

STEP 2: For each changed file, check:

SECURITY (CRITICAL - blocks commit):
- Hardcoded credentials, API keys, tokens, secrets
- SQL injection (raw string queries instead of parameterized)
- Missing input validation on API endpoints
- Unvalidated user input in database operations
- Path traversal risks
- Exposed internal error messages

CODE QUALITY (HIGH):
- Functions over 50 lines
- Files over 800 lines
- Nesting depth over 4 levels
- Missing error handling (bare try/except, no logging)
- print() or console.log statements left in
- Mutation patterns where immutability preferred
- Missing type hints on public functions

BEST PRACTICES (MEDIUM):
- Missing docstrings on public APIs
- Inconsistent naming conventions
- Missing tests for new functionality
- Dead code or unused imports

STEP 3: Generate report with severity, file:line, issue description, suggested fix.

STEP 4: If CRITICAL issues found, list them prominently and recommend blocking commit until fixed.

OUTPUT FORMAT: Concise list grouped by severity. No verbose explanations.
