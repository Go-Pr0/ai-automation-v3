---
name: security-review
description: "Deep security audit focusing on OWASP Top 10 and crypto trading specifics"
---

Comprehensive security review. This is critical for a financial/trading platform.

OWASP TOP 10 CHECKS:

1. INJECTION: Search for raw SQL, f-strings in queries, unsanitized input in database ops. All queries must use parameterized statements via SQLAlchemy.

2. BROKEN AUTH: Verify JWT validation on all protected routes. Check token expiry. Verify user_id filtering on all data access. Check API key encryption (MASTER_AES_KEY usage).

3. SENSITIVE DATA: Search for hardcoded secrets, API keys in code. Verify .env usage. Check error messages don't leak internal details.

4. XXE: Check XML parsing if any. Disable external entities.

5. BROKEN ACCESS CONTROL: Verify all portfolio/position/order operations filter by user_id. Check user can't access other users' data.

6. SECURITY MISCONFIG: Check CORS settings. Verify rate limiting. Check debug mode disabled in prod.

7. XSS: Check frontend sanitizes user input. Verify no dangerouslySetInnerHTML without sanitization.

8. INSECURE DESERIALIZATION: Check pickle/marshal usage. Validate JSON schemas.

9. VULNERABLE COMPONENTS: Check for known vulnerable dependencies.

10. INSUFFICIENT LOGGING: Verify auth failures logged. Check sensitive operations audited.

TRADING-SPECIFIC:
- Bybit API key storage (must be AES-256 encrypted)
- Order validation (quantity, price bounds)
- Race conditions in order execution
- Balance checks before trades
- Rate limiting on trade endpoints

OUTPUT: List findings by severity (CRITICAL/HIGH/MEDIUM/LOW). File:line for each. Recommended fix.
