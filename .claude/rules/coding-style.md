IMMUTABILITY (CRITICAL):
- Never mutate objects directly
- Use spread operator for updates
- Return new objects from functions

FILE ORGANIZATION:
- Many small files over few large files
- 200-400 lines typical, 800 max
- One class/component per file
- Group by feature/domain not by type

ERROR HANDLING:
- Always handle errors
- Log errors with context
- No bare catch clauses that swallow errors silently

TYPE SAFETY:
- All functions have explicit types
- No any types unless absolutely necessary
- TypeScript strict mode
- Use zod for runtime validation at boundaries

NAMING:
- Descriptive names over abbreviations
- Functions: verbNoun pattern (camelCase)
- Types/Interfaces: PascalCase nouns
- Variables: camelCase
- Constants: UPPER_SNAKE_CASE

NO COMMENTS NEEDED FOR:
- Self-documenting code
- Obvious operations
- Removed code (just delete it)

COMMENTS FOR:
- Complex algorithms
- Non-obvious business logic
- External API quirks
