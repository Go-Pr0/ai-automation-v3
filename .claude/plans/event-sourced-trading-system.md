# Portfolio Event Sourcing Plan

## Problem Statement

The `portfolios` table stores mutable state. An attacker with database access can modify `capital`, `positions`, or any other field with no trace:

```sql
UPDATE portfolios SET capital = 1000000 WHERE portfolio_id = 'abc';
```

We need tamper-evidence: an append-only record of all state changes that can detect unauthorized modifications.

---

## Architecture Context

### Services That Access User Database

| Service | Database Access | Portfolio Operations |
|---------|-----------------|---------------------|
| index-service | Full CRUD | All trading operations |
| order-service | Full CRUD | Triggers limit/TWAP/TP/SL executions |
| auth-service | Users table only | None |

All services connect to a single private PostgreSQL instance on Railway.

### Current Authentication Model

Users sign with their wallet **once at order creation**. All subsequent modifications use JWT authentication:

| Operation | Authentication |
|-----------|---------------|
| Create order | EIP-712 wallet signature |
| Increase/decrease size | JWT only |
| Set TP/SL | JWT only |
| Close position | JWT only |
| Pause/resume TWAP | JWT only |
| Cancel order | JWT only |

This UX pattern must be preserved. We will not require additional wallet signatures for modifications.

---

## Solution: Append-Only Event Table

### Core Concept

Every portfolio state change writes an immutable event. The `portfolios` table remains the read-optimized snapshot, but the `portfolio_events` table is the source of truth.

Before executing any trade, we verify the snapshot matches the events. If they don't match, someone tampered with the snapshot.

### Event Categories

**user_signed**: The initial order creation. Contains the EIP-712 signature proving user authorized this order with specific parameters.

**system_derived**: All modifications after creation. Protected by:
- JWT authentication at the API layer
- Append-only table (no UPDATE/DELETE possible)
- ExecutionGuard verification before trades

---

## Database Schema

### Events Table

```sql
CREATE TABLE portfolio_events (
    id BIGSERIAL PRIMARY KEY,
    event_id UUID NOT NULL UNIQUE DEFAULT gen_random_uuid(),

    portfolio_id VARCHAR(64) NOT NULL REFERENCES portfolios(portfolio_id),
    user_id VARCHAR(42) NOT NULL,

    event_type VARCHAR(50) NOT NULL,
    event_category VARCHAR(20) NOT NULL CHECK (event_category IN ('user_signed', 'system_derived')),

    data JSONB NOT NULL,

    signature VARCHAR(132),
    -- NOTE: typed_data_hash removed - redundant with immutable storage + signature verification
    -- The signature cryptographically proves the user signed specific parameters.
    -- To verify: reconstruct typed_data from event.data, recover signer from signature.
    -- If data was tampered, recovered signer won't match user_id.

    execution_number INTEGER,
    max_executions INTEGER,

    created_by VARCHAR(32) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT signature_required_for_user_signed CHECK (
        event_category != 'user_signed' OR signature IS NOT NULL
    ),
    CONSTRAINT valid_created_by CHECK (
        created_by IN ('index-service', 'order-service')
    )
);

CREATE INDEX idx_events_portfolio ON portfolio_events(portfolio_id, created_at);
CREATE INDEX idx_events_user ON portfolio_events(user_id);

CREATE UNIQUE INDEX idx_unique_execution
ON portfolio_events(portfolio_id, execution_number)
WHERE execution_number IS NOT NULL;
```

### Immutability Triggers

```sql
CREATE FUNCTION prevent_event_modification() RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'portfolio_events is immutable';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER no_update BEFORE UPDATE ON portfolio_events
FOR EACH ROW EXECUTE FUNCTION prevent_event_modification();

CREATE TRIGGER no_delete BEFORE DELETE ON portfolio_events
FOR EACH ROW EXECUTE FUNCTION prevent_event_modification();
```

### Append Function

```sql
CREATE FUNCTION append_event(
    p_event_id UUID,
    p_portfolio_id VARCHAR(64),
    p_user_id VARCHAR(42),
    p_event_type VARCHAR(50),
    p_event_category VARCHAR(20),
    p_data JSONB,
    p_signature VARCHAR(132) DEFAULT NULL,
    p_execution_number INTEGER DEFAULT NULL,
    p_max_executions INTEGER DEFAULT NULL,
    p_created_by VARCHAR(32) DEFAULT 'index-service'
) RETURNS BIGINT AS $$
DECLARE
    v_id BIGINT;
    v_last_type VARCHAR(50);
    v_max_exec INTEGER;
BEGIN
    -- ORDER_CREATED must exist before any other event
    IF p_event_type != 'ORDER_CREATED' THEN
        IF NOT EXISTS (
            SELECT 1 FROM portfolio_events
            WHERE portfolio_id = p_portfolio_id AND event_type = 'ORDER_CREATED'
        ) THEN
            RAISE EXCEPTION 'ORDER_CREATED must be first event';
        END IF;
    END IF;

    -- Cannot append to terminated portfolio
    SELECT event_type INTO v_last_type
    FROM portfolio_events
    WHERE portfolio_id = p_portfolio_id
    ORDER BY id DESC LIMIT 1;

    IF v_last_type IN ('ORDER_CANCELLED', 'POSITION_CLOSED', 'ORDER_EXPIRED') THEN
        RAISE EXCEPTION 'Portfolio is terminated';
    END IF;

    -- Validate execution_number against max_executions
    IF p_execution_number IS NOT NULL THEN
        SELECT max_executions INTO v_max_exec
        FROM portfolio_events
        WHERE portfolio_id = p_portfolio_id AND event_type = 'ORDER_CREATED';

        IF v_max_exec IS NOT NULL AND p_execution_number > v_max_exec THEN
            RAISE EXCEPTION 'Exceeds max_executions';
        END IF;
    END IF;

    INSERT INTO portfolio_events (
        event_id, portfolio_id, user_id, event_type, event_category,
        data, signature, execution_number, max_executions, created_by
    ) VALUES (
        p_event_id, p_portfolio_id, p_user_id, p_event_type, p_event_category,
        p_data, p_signature, p_execution_number, p_max_executions, p_created_by
    ) RETURNING id INTO v_id;

    RETURN v_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

ALTER FUNCTION append_event SET search_path = public;
```

### Permissions

```sql
REVOKE ALL ON portfolio_events FROM PUBLIC;

-- Grant SELECT for reads, EXECUTE for appending via function
GRANT SELECT ON portfolio_events TO app_user;
GRANT USAGE ON SEQUENCE portfolio_events_id_seq TO app_user;
GRANT EXECUTE ON FUNCTION append_event TO app_user;

-- Prevent schema hijacking
REVOKE CREATE ON SCHEMA public FROM app_user;
```

---

## Event Types

### User-Signed (Requires Wallet Signature)

| Event | Trigger | Data |
|-------|---------|------|
| ORDER_CREATED | New order submission | capital, direction, leverage, index_id, order_type, margin_mode, trading_mode, max_executions |

This is the only event requiring a signature. It anchors the entire portfolio lifecycle to a cryptographic proof of user intent.

### System-Derived (No Signature)

**Trade Execution Events:**

| Event | Trigger | Data |
|-------|---------|------|
| TRADE_EXECUTED | Trades fill on exchange | positions[], fees, market_cap, execution_number (for TWAP/scaled) |
| ORDER_FILLED | Order fully executed (market/limit) | - |

**Size Modification Events:**

| Event | Trigger | Data |
|-------|---------|------|
| SIZE_INCREASED | User adds to position | amount, new_capital, percent, fees, positions[] |
| SIZE_DECREASED | User reduces position | amount, new_capital, percent, fees, realized_pnl, positions[] |

**Exit Order Events:**

| Event | Trigger | Data |
|-------|---------|------|
| EXIT_ORDERS_SET | User configures TP/SL | take_profits[], stop_losses[] |
| TP_TRIGGERED | Take profit level hit | level_id, percentage, market_cap, realized_pnl, fees |
| SL_TRIGGERED | Stop loss level hit | level_id, percentage, market_cap, realized_pnl, fees |

**Termination Events:**

| Event | Trigger | Data |
|-------|---------|------|
| PARTIAL_CLOSE | TP/SL triggers partial exit | percentage, realized_pnl, fees, remaining_positions[] |
| POSITION_CLOSED | Full exit | realized_pnl, exit_market_cap, fees |
| ORDER_CANCELLED | User cancels pending order | reason |
| ORDER_EXPIRED | Time-based expiry | reason |

**TWAP-Specific Events:**

| Event | Trigger | Data |
|-------|---------|------|
| TWAP_SLICE | Slice executes | slice_number, execution_number, capital_used, fees, positions[] |
| TWAP_PAUSED | User pauses | - |
| TWAP_RESUMED | User resumes | - |

**Scaled Entry Events:**

| Event | Trigger | Data |
|-------|---------|------|
| SCALED_ENTRY_TRIGGERED | Entry level hit | level_id, execution_number, capital_used, fees, positions[] |

**Pending Order Events:**

| Event | Trigger | Data |
|-------|---------|------|
| LIMIT_ORDER_UPDATED | User modifies pending limit | old_capital, new_capital, old_target, new_target |

---

## Example Lifecycle: Market Order Long

User opens $1000 long → updates TP/SL → increases size 50% → decreases size 25% → closes.

### Step 1: Open Market Order ($1000 long)

**Snapshot changes:**
- `capital`: $1000
- `positions`: [{symbol: "BTC", current_qty: 0.02, entry_qty: 0.02}, ...]
- `entry_market_cap`: $4.2T
- `total_fees`: $2.50
- `status`: "open"

**Events written (same transaction):**
```
1. ORDER_CREATED (user_signed)
   data: {capital: "1000", direction: "long", leverage: 10, ...}
   signature: "0x..."
   max_executions: 1

2. TRADE_EXECUTED (system_derived)
   data: {positions: [...], fees: "2.50", market_cap: "4200000000000"}
   execution_number: 1
```

### Step 2: Update TP/SL

**Snapshot changes:**
- `exit_orders`: {take_profits: [{market_cap_target: 5T, percentage: 100}], stop_losses: [...]}

**Events written:**
```
3. EXIT_ORDERS_SET (system_derived)
   data: {take_profits: [...], stop_losses: [...]}
```

### Step 3: Increase Size 50% (+$500)

**Snapshot changes:**
- `capital`: $1000 → $1500
- `positions`: each coin's `current_qty` increases 50%
- `total_fees`: $2.50 → $3.75

**Events written:**
```
4. SIZE_INCREASED (system_derived)
   data: {amount: "500", new_capital: "1500", percent: 50, fees: "1.25", positions: [...]}
```

### Step 4: Decrease Size 25% (-$375)

**Snapshot changes:**
- `capital`: $1500 → $1125
- `positions`: each coin's `current_qty` decreases 25%
- `total_fees`: $3.75 → $4.70
- `realized_pnl`: $0 → $45 (profit from partial close)

**Events written:**
```
5. SIZE_DECREASED (system_derived)
   data: {amount: "375", new_capital: "1125", percent: -25, fees: "0.95", realized_pnl: "45", positions: [...]}
```

### Step 5: Close Position

**Snapshot changes:**
- `status`: "open" → "closed"
- `positions`: [...] → []
- `exit_market_cap`: $4.5T
- `total_fees`: $4.70 → $6.50
- `realized_pnl`: $45 → $180

**Events written:**
```
6. POSITION_CLOSED (system_derived)
   data: {realized_pnl: "135", exit_market_cap: "4500000000000", fees: "1.80"}
```

### Final Event Log

| # | Event | Category | Capital Impact |
|---|-------|----------|----------------|
| 1 | ORDER_CREATED | user_signed | +$1000 |
| 2 | TRADE_EXECUTED | system_derived | - |
| 3 | EXIT_ORDERS_SET | system_derived | - |
| 4 | SIZE_INCREASED | system_derived | +$500 |
| 5 | SIZE_DECREASED | system_derived | -$375 |
| 6 | POSITION_CLOSED | system_derived | - (terminal) |

**ExecutionGuard verification before Step 5:**
- Sum capital events: $1000 + $500 - $375 = $1125 ✓ matches snapshot
- Max execution_number: 1 ✓ matches execution_count
- Not terminated: ✓ no terminal event yet

---

## Execution Guard

Before any trade execution, verify the snapshot matches events.

### What We Verify

| Check | Why | Tolerance |
|-------|-----|-----------|
| Capital | Prevents inflating tradeable amount | $0.01 |
| Execution count | Prevents exceeding signed max_executions | Exact match |
| Termination status | Prevents trading on closed portfolios | - |

### What We Don't Verify (And Why)

| Field | Why Not Verified |
|-------|------------------|
| total_fees | Audit concern only, doesn't affect trading authority |
| realized_pnl | Historical record, doesn't affect future trades |
| positions | Complex to verify, capital is the constraint that matters |

### Implementation

```python
class ExecutionGuard:
    TOLERANCE = Decimal("0.01")

    def verify(self, db: Session, portfolio_id: str) -> tuple[bool, str]:
        portfolio = db.query(Portfolio).filter_by(portfolio_id=portfolio_id).first()
        if not portfolio:
            return False, "Not found"

        # Check 1: Capital integrity
        events_capital = self._sum_capital(db, portfolio_id)
        if abs(portfolio.capital - events_capital) > self.TOLERANCE:
            logger.critical(f"TAMPER: {portfolio_id} capital mismatch snapshot={portfolio.capital} events={events_capital}")
            return False, "Capital mismatch"

        # Check 2: Execution count (for TWAP/scaled entry)
        max_exec = self._max_execution_number(db, portfolio_id)
        if portfolio.execution_count != max_exec:
            logger.critical(f"TAMPER: {portfolio_id} execution_count mismatch")
            return False, "Execution count mismatch"

        # Check 3: Not terminated
        if self._is_terminated(db, portfolio_id):
            return False, "Portfolio terminated"

        return True, ""

    def _sum_capital(self, db: Session, portfolio_id: str) -> Decimal:
        """
        Capital = ORDER_CREATED.capital + sum(SIZE_INCREASED.amount) - sum(SIZE_DECREASED.amount)
        """
        result = db.execute(text("""
            SELECT COALESCE(SUM(
                CASE event_type
                    WHEN 'ORDER_CREATED' THEN (data->>'capital')::NUMERIC
                    WHEN 'SIZE_INCREASED' THEN (data->>'amount')::NUMERIC
                    WHEN 'SIZE_DECREASED' THEN -(data->>'amount')::NUMERIC
                    ELSE 0
                END
            ), 0)
            FROM portfolio_events WHERE portfolio_id = :id
        """), {"id": portfolio_id})
        return Decimal(str(result.scalar()))

    def _max_execution_number(self, db: Session, portfolio_id: str) -> int:
        """
        For TWAP/scaled entry: max execution_number from events.
        For market orders: typically 1.
        """
        result = db.execute(text("""
            SELECT COALESCE(MAX(execution_number), 0)
            FROM portfolio_events
            WHERE portfolio_id = :id AND execution_number IS NOT NULL
        """), {"id": portfolio_id})
        return int(result.scalar())

    def _is_terminated(self, db: Session, portfolio_id: str) -> bool:
        result = db.execute(text("""
            SELECT 1 FROM portfolio_events
            WHERE portfolio_id = :id
            AND event_type IN ('ORDER_CANCELLED', 'POSITION_CLOSED', 'ORDER_EXPIRED')
            LIMIT 1
        """), {"id": portfolio_id})
        return result.fetchone() is not None
```

---

## Write Pattern

Every portfolio mutation writes to both snapshot and events atomically:

```python
# Order creation (user_signed)
def create_order(db: Session, request: CreateOrderRequest) -> Portfolio:
    portfolio = Portfolio(
        portfolio_id=generate_id(),
        capital=request.capital,
        execution_count=0,
        ...
    )
    db.add(portfolio)

    db.execute(text("SELECT append_event(:id, :pid, :uid, 'ORDER_CREATED', 'user_signed', :data, :sig, NULL, :max, 'index-service')"), {
        "id": str(uuid4()),
        "pid": portfolio.portfolio_id,
        "uid": request.user_id,
        "data": json.dumps({"capital": str(request.capital), ...}),
        "sig": request.signature,
        "max": request.max_executions,
    })

    db.commit()
    return portfolio

# Size change (system_derived)
def change_size(db: Session, portfolio: Portfolio, percent: float) -> Portfolio:
    amount = portfolio.capital * Decimal(percent / 100)
    portfolio.capital += amount

    db.execute(text("SELECT append_event(:id, :pid, :uid, :type, 'system_derived', :data, NULL, NULL, NULL, 'index-service')"), {
        "id": str(uuid4()),
        "pid": portfolio.portfolio_id,
        "uid": portfolio.user_id,
        "type": "SIZE_INCREASED" if amount > 0 else "SIZE_DECREASED",
        "data": json.dumps({"amount": str(abs(amount)), "new_capital": str(portfolio.capital)}),
    })

    db.commit()
    return portfolio
```

---

## Security Analysis

### What This Protects Against

| Attack | Protection |
|--------|------------|
| Modify existing events | Blocked by UPDATE trigger |
| Delete events | Blocked by DELETE trigger |
| Insert events directly | Blocked by REVOKE INSERT + function-only access |
| Modify snapshot only | Detected by ExecutionGuard |
| Forge ORDER_CREATED | Requires valid EIP-712 signature |
| Exceed max_executions | Blocked by append function |
| Add events after close | Blocked by append function |

### Remaining Attack Vector

An attacker with database credentials could:
1. Call `append_event()` with a fake SIZE_INCREASED
2. Update `portfolios.capital` to match
3. ExecutionGuard would pass

This requires coordinated modification of both tables. The attack bar is significantly higher than current state where a single UPDATE achieves the goal.

### Threat Assessment

| Threat | Likelihood | Impact | Acceptable? |
|--------|------------|--------|-------------|
| App exploit (code bug) | Medium | High | Mitigated by signature at creation |
| DB credential leak | Low | High | Raised bar with coordinated attack requirement |
| Insider/DBA | Very Low | High | Triggers can be disabled by superuser |

For a private Railway PostgreSQL, the residual risk is acceptable. The primary threat (application-level exploits) is fully mitigated by EIP-712 signatures anchoring order creation.

---

## Implementation Files

### New Files

| File | Purpose |
|------|---------|
| `migrations/045_portfolio_events.sql` | Table, triggers, function, permissions |
| `services/index/app/services/trading/execution_guard.py` | Pre-trade verification |

### Modified Files

| File | Change |
|------|--------|
| `services/index/app/routes/portfolios.py` | Append events on create, modify, close |
| `services/index/app/routes/orders.py` | Append ORDER_CREATED event |
| `services/index/app/routes/twap.py` | Append events on create, pause, resume |
| `services/index/app/routes/scaled_entry.py` | Append ORDER_CREATED event |
| `services/index/app/routes/internal.py` | Call ExecutionGuard before trades |
| `services/index/app/services/trading/portfolio_executor.py` | Append TRADE_EXECUTED |
| `services/index/app/services/trading/close_position.py` | Append POSITION_CLOSED |
| `services/index/app/services/trading/modify_position.py` | Append SIZE_INCREASED/DECREASED |
| `services/index/app/services/trading/partial_close.py` | Append PARTIAL_CLOSE |

### Remove Later

| Item | Action |
|------|--------|
| `portfolios.events` column | Stop writing, then drop in future migration |

---

## Migration Plan

### Phase 1: Infrastructure
Deploy the events table, triggers, and append function. No application changes yet.

### Phase 2: Dual-Write
Modify application to write events alongside snapshot updates. Same transaction ensures atomicity.

### Phase 3: Monitor
Add ExecutionGuard in logging mode. Alerts on mismatch but doesn't block.

### Phase 4: Enforce
Enable blocking mode. Mismatches halt execution.

### Phase 5: Backfill
Create ORDER_CREATED events for existing portfolios from `execution_approval` data.

### Phase 6: Cleanup
Remove `portfolios.events` JSONB column and related code.

---

## Summary

This system provides tamper-evidence for portfolio state:

1. **Append-only events**: Immutable record of all changes
2. **Database triggers**: Block UPDATE/DELETE at DB level
3. **Controlled insert**: Only through validated function
4. **Snapshot verification**: ExecutionGuard catches tampering before trades
5. **Cryptographic anchor**: ORDER_CREATED proves user intent with signature

The design preserves current UX (sign once at creation) while adding detection for unauthorized modifications.
