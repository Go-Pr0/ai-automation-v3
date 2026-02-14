ZERO BACKWARD COMPATIBILITY:

When you change something, DELETE what it replaces entirely.

NO:
- Legacy columns kept "just in case"
- Old function signatures with new ones
- Adapter methods converting old to new
- Commented-out code
- Deprecation warnings or logic
- Translation layers mapping formats
- Fallback logic for old shapes
- Conditional old vs new paths
- Type unions with legacy shapes
- Re-exports for backward compat

YES:
- Delete replaced code
- Update all references immediately
- Rename means delete old name
- Changed schema means update all usages
- Removed field means remove all accesses

TRANSLATION LAYER DETECTION:

If you find yourself writing:
- Function converting old format to new
- Mapping old field names to new
- Handling missing fields with defaults
- Normalizing legacy data shapes

STOP. This is a translation layer masking a deeper mismatch.

Report:
1. What the mismatch is
2. What refactoring would fix it properly
3. Full scope of changes needed

Then ask user how to proceed. Do not implement the translation layer.
