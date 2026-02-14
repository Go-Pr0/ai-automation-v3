TESTING REQUIREMENTS:

BUILD VERIFICATION:
- Run: npm run build (TypeScript compilation)
- Zero type errors before committing
- Test manually if no automated tests exist

TEST STRUCTURE:
```typescript
describe("moduleName", () => {
  it("should [expected behavior] when [condition]", () => {
    // Arrange
    // Act
    // Assert
  });
});
```

MOCKING:
- Mock at boundaries (external APIs, file system for unit tests)
- Don't mock internal implementation details

RUN TESTS:
- Build: npm run build
- Tests: npm test (if configured)
