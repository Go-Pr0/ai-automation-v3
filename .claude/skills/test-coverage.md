---
name: test-coverage
description: "Analyze test coverage and identify gaps"
---

Analyze test coverage and suggest tests for uncovered code.

STEP 1 RUN COVERAGE:
- Python: pytest --cov=services --cov-report=term-missing
- Frontend: npm run test -- --coverage

STEP 2 IDENTIFY GAPS:
- List files below 80% coverage
- List functions with 0% coverage
- List critical paths without tests (auth, trading, orders)

STEP 3 PRIORITIZE:
- CRITICAL: Auth, trading logic, order execution, balance calculations
- HIGH: API routes, service methods, data transformations
- MEDIUM: Utility functions, formatters, validators
- LOW: Constants, types, simple getters

STEP 4 SUGGEST TESTS:
For each uncovered critical path:
- Describe test scenario
- List edge cases to cover
- Identify mocking needs

STEP 5 WRITE TESTS:
If requested, write tests for highest priority gaps first.
Follow project test patterns in tests/ directory.
Use existing fixtures from conftest.py.

TARGET: 80%+ coverage on all services. 100% on critical financial logic.

OUTPUT: Coverage report summary. Prioritized list of gaps. Suggested test scenarios.
