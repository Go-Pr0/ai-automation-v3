---
name: tdd
description: "Test-driven development workflow"
---

Implement feature using strict TDD methodology.

STEP 1 DEFINE: Understand what needs to be built. Define expected behavior clearly.

STEP 2 WRITE TEST FIRST (RED):
- Create test file if needed (tests/unit/*, tests/e2e/*, tests/integration/*)
- Write test for expected behavior
- Run test - it MUST fail (red)
- If test passes, the test is wrong or feature already exists

STEP 3 IMPLEMENT (GREEN):
- Write minimal code to make test pass
- No extra features, no cleanup, just pass the test
- Run test - it MUST pass (green)

STEP 4 REFACTOR:
- Clean up implementation while keeping tests green
- Extract helpers if needed
- Improve naming
- Run tests after each change - must stay green

STEP 5 REPEAT:
- Identify next behavior to implement
- Write test (red)
- Implement (green)
- Refactor
- Continue until feature complete

TEST STRUCTURE (pytest):
```python
def test_[behavior]_[condition]_[expected]:
    # Arrange
    ...
    # Act
    ...
    # Assert
    ...
```

MOCKING: Use pytest-mock for external services. Mock at boundary, not deep inside.

COVERAGE: Aim for 80%+ on new code. Run pytest --cov to verify.

OUTPUT: Report tests written, implementation completed, coverage achieved.
