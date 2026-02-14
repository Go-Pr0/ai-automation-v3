---
name: e2e
description: "Generate and run end-to-end tests"
---

Generate and run E2E tests for TraeDX platform.

TEST ENVIRONMENT:
- Start: ./start-e2e-environment.sh
- Run: pytest tests/e2e/ -v
- Stop: ./stop-e2e-environment.sh

TEST STRUCTURE:
- tests/e2e/ - E2E test directory
- tests/e2e/conftest.py - Shared fixtures
- tests/e2e/utils/ - Test utilities (TradingClient, MarketInjector, etc.)

CRITICAL USER JOURNEYS:
1. Auth flow: register → login → verify token
2. Portfolio creation: create portfolio → verify in DB
3. Index creation: create index → set composition → verify
4. Position management: open position → verify → close → verify
5. Order lifecycle: place order → fill/cancel → verify
6. Rebalancing: trigger rebalance → verify drift correction
7. Trade execution: place trade → verify Bybit call → verify position update

WRITING E2E TESTS:
```python
@pytest.mark.e2e
async def test_[journey_name](e2e_config, trading_client, db_verifier):
    # Setup
    ...
    # Execute journey
    ...
    # Verify outcomes
    ...
```

UTILITIES:
- TradingClient: HTTP client for API calls
- MarketInjector: Inject market data for tests
- TaskTrigger: Trigger background tasks
- DBVerifier: Verify database state

ISOLATION: Each test creates own user/portfolio. Clean up after test.

OUTPUT: Report tests written, journey covered, results.
