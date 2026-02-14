SECURITY RULES:

SECRETS:
- Never hardcode API keys, passwords, tokens
- Use environment variables via config
- Never commit .env files or credentials

SUBPROCESS EXECUTION:
- Always quote paths in shell commands (JSON.stringify or template literals)
- Never interpolate untrusted input into shell commands
- Use execSync with explicit encoding and stdio options

FILE SYSTEM:
- Validate paths before reading/writing
- Don't follow symlinks outside project boundaries
- Use path.join/path.resolve, never string concatenation for paths

ERROR HANDLING:
- Don't leak internal errors to users
- Log errors with context for debugging
- Return generic error messages in MCP tool responses
