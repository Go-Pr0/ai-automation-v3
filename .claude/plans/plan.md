# 4-Service Decomposition Plan: Index Service → Index + Portfolio + Order Lifecycle + Analytics

## Source Codebase
`/Users/lampe/Documents/development/projects/repo-HL-klinechart/`

All paths below are relative to this root unless stated otherwise.

---

## CRITICAL INSTRUCTION FOR ALL AGENTS

Every agent executing this plan MUST:
1. **READ files before modifying them** — never guess at contents
2. **Use `cp` commands** to copy files — never rewrite existing code by hand
3. **Only change import paths** after copying — never alter business logic
4. **Preserve 100% of functionality** — if you don't understand what something does, copy it anyway
5. **Pass full context to sub-agents** — every sub-agent must receive the architecture overview, the security model, and the specific cross-service dependencies for their stage
6. **Zero backward compatibility** — no legacy shims, no translation layers, no commented-out code

---

## ARCHITECTURE OVERVIEW

### Current State
One god service (`index-service`, ~37,700 LOC, 145 files) handling 8+ domains. 88/101 frontend endpoints route here.

### Target State
4 focused services sharing the same PostgreSQL databases via `traedx_common` ORM:

```
                          API Gateway (8080)
                               |
          +--------------------+--------------------+--------------------+
          |                    |                    |                    |
   /api/indices/*       /api/portfolios/*    /api/orders/*        /api/analytics/*
   /api/share/*         /api/account/*       /api/twap/*          /api/calendar-notes/*
   /api/market-data/*   /api/agent/*         /api/scaled-entry/*
   /api/public/*        /api/notifications/* /api/order-approval/*
                        /api/in-app-notif/*
          |                    |                    |                    |
          v                    v                    v                    v
   +-----------+      +----------------+    +------------------+   +-------------+
   | Index     |      | Portfolio      |    | Order Lifecycle  |   | Analytics   |
   | Service   |      | Service        |    | Service          |   | Service     |
   | port 8000 |      | port 8002      |    | port 8004        |   | port 8003   |
   | ~8,500 LOC|      | ~12,000 LOC    |    | ~10,500 LOC      |   | ~6,700 LOC  |
   +-----------+      +----------------+    +------------------+   +-------------+
          |                |       |               |
          |                v       |               |
          |         +------------+ |               |
          |         | Trade      | |               |
          |         | Executor   | |               |
          |         | (internal) | |               |
          |         +------------+ |               |
          |                        |               |
          +--- Shared DB ----------+---------------+
               (user_data + market_data)

   +----------------+
   | Order Service  |  → Order Lifecycle Service /internal/*
   | (bg poller)    |    (retarget URL from index to order-lifecycle)
   +----------------+
```

### Service Responsibilities

**Index Service (port 8000)** — "The Product Catalog"
- Index CRUD, composition calculation, weight methods
- Market data endpoints, public stats
- System index seeding (TOTAL, TOTAL3, OTHERS)
- Composition rebalance scheduler (daily mcap flip detection)
- Admin routes for market data, ingest control, cron supply

**Portfolio Service (port 8002)** — "The State Owner and Executor"
- Portfolio CRUD (list, open via market order, close, modify)
- Trade execution pipeline (portfolio_executor → trade_executor_client → trade-executor service)
- Position state management, PnL calculation, position sync
- Account operations (dashboard, balance, settings, Kelly criterion)
- Agent wallet lifecycle
- Notification hub + pushover + in-app notifications
- Audit logging

**Order Lifecycle Service (port 8004)** — "The Orchestrator"
- Order creation (unified order creator for all types)
- TWAP lifecycle (create, pause, resume, cancel, slice orchestration)
- Scaled entry lifecycle (create, cancel, level management, triggering)
- Limit order management (create, update, cancel, triggering)
- Exit order triggering (TP/SL partial close coordination)
- Order approval (EIP-712 typed data building + signature verification)
- All /internal/* endpoints (what order-service calls)
- Circuit breaker + task safety

**Analytics Service (port 8003)** — "The Read-Only Reporter"
- Performance statistics
- Trade replay
- Calendar notes/journaling

### TWO-TIER SIGNATURE SECURITY MODEL

Both Portfolio Service and Order Lifecycle Service need signing capabilities:

**Tier 1 — Client-Side EIP-712 Wallet Signatures (User Authorization)**
- User signs order parameters in wallet
- `OrderVerificationService` verifies signatures
- Stored in `portfolio.execution_approval` JSONB
- `get_order_approval_service()` from traedx_common validates/records executions
- **Used by**: Order Lifecycle Service (at order creation + slice/trigger time)
- **Used by**: Portfolio Service (at market order creation time in routes/portfolios.py)

**Tier 2 — Server-Side HMAC-SHA256 Event Signatures (Tamper Prevention)**
- `EventSigningService` signs all portfolio_events with server_signature
- `ExecutionGuard` verifies ORDER_CREATED signature before any trade execution
- Prevents direct DB INSERT tampering
- **Used by**: Both services (both write signed events to portfolio_events)

**Resolution**: Extract to `traedx_common`:
- `EventSigningService` (stateless — takes secret key, signs/verifies)
- `ExecutionGuard` (stateless — takes db session, verifies events)
- `OrderVerificationService` (stateless — delegates to get_order_approval_service)

Both services get `EVENT_SIGNING_SECRET` in their config. Only Portfolio Service gets `MASTER_AES_KEY` (for agent wallet encryption).

### CROSS-SERVICE CALL PATTERNS

**Direct to service (no hop):**
- User opens portfolio → Gateway → Portfolio Service
- User creates TWAP → Gateway → Order Lifecycle Service (DB write only)
- User views analytics → Gateway → Analytics Service

**Routed through another service (one extra hop, only for automated execution):**
- TWAP slice: order-service → Order Lifecycle Service → Portfolio Service /internal/execute-adjustment
- Limit order trigger: order-service → Order Lifecycle Service → Portfolio Service /internal/execute-adjustment
- Scaled entry trigger: order-service → Order Lifecycle Service → Portfolio Service /internal/execute-adjustment
- Exit order trigger: order-service → Order Lifecycle Service → Portfolio Service /internal/execute-partial-close
- Composition rebalance: Index Service → Portfolio Service /internal/execute-adjustment

### SHARED FUNCTIONS NEEDED BY MULTIPLE SERVICES

These currently live in `services/index/app/services/index/` and are imported by trading, orders, and analytics code:

| Function | Used by | Resolution |
|----------|---------|------------|
| `calculate_index_composition(db, index)` | Portfolio (executor), Order Lifecycle (TWAP/SE creation), Analytics (drift) | Move to traedx_common |
| `fetch_coin_map(market_db)` | Portfolio (close, modify, sync, partial close) | Move to traedx_common |
| `get_multipliers(index)` | Portfolio (order_validation) | Move to traedx_common |
| `serialize_composition(coins)` | Order Lifecycle (TWAP creation) | Move to traedx_common |
| `get_composition_symbols(db, index)` | Portfolio (order_validation) | Move to traedx_common |
| `get_index_coins_for_type(index)` | Analytics (trade_replay helpers) | Move to traedx_common |

These functions already take `db` session parameters. The only issue is `composition_calculator.py` importing `from app.db import get_market_session` for internal helper queries. Refactor: make all DB access go through passed session parameters.

---

## STAGE OVERVIEW & DEPENDENCIES

```
Stage 1: Common Library Enhancements
    |
    +-- Stage 2a: Portfolio Service scaffold  }  PARALLEL
    +-- Stage 2b: Order Lifecycle scaffold    }  (independent scaffolds)
    +-- Stage 2c: Analytics Service scaffold  }
    |
    Stage 3: Portfolio Service migration      ← CRITICAL PATH (largest)
    |
    Stage 4: Order Lifecycle Service migration ← SEQUENTIAL after 3 (shares routes/__init__.py split)
    |
    Stage 5: Analytics Service migration      ← SEQUENTIAL after 4 (cleanest domain)
    |
    Stage 6: Index Service cleanup            ← Remove all moved files
    |
    +-- Stage 7a: API Gateway updates         }  PARALLEL
    +-- Stage 7b: Order-Service updates       }  (independent)
    |
    Stage 8: Docker Compose + Deployment
```

---

## STAGE 1: COMMON LIBRARY ENHANCEMENTS

**Goal**: Move shared utilities to `traedx_common` so all 4 services can import them.
**Dependencies**: None
**Risk**: Low (additive changes, index-service keeps working with updated imports)

### Files to READ first (MANDATORY)

```
services/common/traedx_common/__init__.py
services/common/traedx_common/infrastructure/__init__.py
services/common/traedx_common/infrastructure/security/__init__.py
services/common/traedx_common/infrastructure/security/order_approval.py
services/index/app/services/security/__init__.py
services/index/app/services/security/event_signing.py
services/index/app/services/trading/execution_guard.py
services/index/app/services/orders/order_verification_service.py
services/index/app/utils/auth.py
services/index/app/utils/encryption.py
services/index/app/infrastructure/notifications/__init__.py
services/index/app/infrastructure/notifications/hub.py
services/index/app/infrastructure/notifications/pushover_client.py
services/index/app/services/index/composition_calculator.py
services/index/app/services/index/asset_metadata_service.py
services/index/app/services/index/weight_calculator.py
services/index/app/services/index/volatility_service.py
services/index/app/services/index/weight_methods/__init__.py
services/index/app/services/index/weight_methods/protocol.py
services/index/app/services/index/weight_methods/equal.py
services/index/app/services/index/weight_methods/market_cap.py
services/index/app/services/index/weight_methods/inverse_volatility.py
services/index/app/services/index/weight_methods/risk_parity.py
services/index/app/services/index/__init__.py
```

### Step 1.1: Move Security Utilities

```bash
# Event signing service (HMAC-SHA256)
cp services/index/app/services/security/event_signing.py \
   services/common/traedx_common/infrastructure/security/event_signing.py

# Execution guard (pre-trade integrity verification)
cp services/index/app/services/trading/execution_guard.py \
   services/common/traedx_common/infrastructure/security/execution_guard.py

# Order verification service (EIP-712 signature verification)
cp services/index/app/services/orders/order_verification_service.py \
   services/common/traedx_common/infrastructure/security/order_verification.py
```

**Import fixes in copied files:**

`event_signing.py`:
- Change `from app.config import settings` → Make secret_key a constructor parameter (it already is — `__init__(self, secret_key: bytes)`)
- Remove the `get_event_signing_service()` singleton factory (each service creates its own instance)
- Add a generic factory function: `def create_event_signing_service(secret_base64: str) -> EventSigningService`

`execution_guard.py`:
- Change `from app.services.security import get_event_signing_service` → `from traedx_common.infrastructure.security.event_signing import EventSigningService`
- Make the guard accept an `EventSigningService` instance via constructor instead of calling the global singleton
- Change `from traedx_common import get_logger, Portfolio` → keep as-is (already uses common)

`order_verification.py`:
- Change `from traedx_common import get_order_approval_service` → keep as-is (already uses common)
- Change `from app.db import ...` → Remove (caller passes db session)
- Ensure all DB access goes through passed session parameter

**Update `services/common/traedx_common/infrastructure/security/__init__.py`:**
Add exports for new modules:
```python
from .event_signing import EventSigningService, create_event_signing_service
from .execution_guard import ExecutionGuard
from .order_verification import OrderVerificationService
from .order_approval import OrderApprovalService, get_order_approval_service
```

**Update `services/common/traedx_common/__init__.py`:**
Add to exports:
```python
from traedx_common.infrastructure.security import (
    EventSigningService, create_event_signing_service,
    ExecutionGuard, OrderVerificationService,
)
```

### Step 1.2: Move Auth Utilities

```bash
cp services/index/app/utils/auth.py \
   services/common/traedx_common/auth.py
```

**Import fixes:**
- `auth.py` contains `require_user_id`, `optional_user_id`, `require_admin_user`, `is_public_user`
- These use `from fastapi import Depends, Header, HTTPException, Request`
- These are already framework-level utilities with no `app.*` imports
- Add to `traedx_common/__init__.py` exports

### Step 1.3: Move Encryption Utilities

```bash
cp services/index/app/utils/encryption.py \
   services/common/traedx_common/encryption.py
```

**Import fixes:**
- Change `from app.config import settings` → Make `master_key` a parameter to `encrypt_secret()` and `decrypt_secret()`
- Signature becomes: `def encrypt_secret(plaintext: str, master_key_b64: str) -> tuple[str, str]`
- Signature becomes: `def decrypt_secret(nonce_b64: str, ciphertext_b64: str, master_key_b64: str) -> str`
- Each service passes its own `settings.master_aes_key`
- Add to `traedx_common/__init__.py` exports

### Step 1.4: Move Notification Infrastructure

```bash
mkdir -p services/common/traedx_common/infrastructure/notifications

cp services/index/app/infrastructure/notifications/__init__.py \
   services/common/traedx_common/infrastructure/notifications/__init__.py

cp services/index/app/infrastructure/notifications/hub.py \
   services/common/traedx_common/infrastructure/notifications/hub.py

cp services/index/app/infrastructure/notifications/pushover_client.py \
   services/common/traedx_common/infrastructure/notifications/pushover_client.py
```

**Import fixes in `hub.py`:**
- Change `from app.utils import decrypt_secret` → `from traedx_common.encryption import decrypt_secret`
- Change `from app.infrastructure.notifications.pushover_client import pushover_client` → `from traedx_common.infrastructure.notifications.pushover_client import pushover_client`
- The hub's `_send_pushover()` method calls `decrypt_secret(nonce, ciphertext)` — update to pass `master_key` parameter
- Add `master_aes_key` as constructor parameter to `NotificationHub`:
  ```python
  def __init__(self, master_aes_key: str | None = None):
      self._master_aes_key = master_aes_key
  ```
- Each service creates: `notification_hub = NotificationHub(master_aes_key=settings.master_aes_key)`

**Import fixes in `pushover_client.py`:**
- No `app.*` imports — already self-contained (uses `os.getenv` and `httpx`)
- No changes needed

### Step 1.5: Move Index Composition Functions

```bash
mkdir -p services/common/traedx_common/index

cp services/index/app/services/index/composition_calculator.py \
   services/common/traedx_common/index/composition_calculator.py

cp services/index/app/services/index/asset_metadata_service.py \
   services/common/traedx_common/index/asset_metadata_service.py

cp services/index/app/services/index/weight_calculator.py \
   services/common/traedx_common/index/weight_calculator.py

cp services/index/app/services/index/volatility_service.py \
   services/common/traedx_common/index/volatility_service.py

cp -r services/index/app/services/index/weight_methods \
   services/common/traedx_common/index/weight_methods
```

**Create `services/common/traedx_common/index/__init__.py`:**
```python
from .composition_calculator import (
    CoinData,
    TARGET_COUNT,
    calculate_index_composition,
    calculate_top_n_composition,
    calculate_range_composition,
    calculate_index_total_market_cap,
    get_index_coins_for_type,
    get_composition_symbols,
    get_multipliers,
    serialize_composition,
    batch_calculate_index_levels,
)
from .asset_metadata_service import (
    fetch_coin_map,
    fetch_metadata_map,
    fetch_multipliers_for_index,
    get_qty_step,
    get_min_order_qty,
    get_coin_data,
    DEFAULT_QTY_STEP,
)
from .weight_calculator import (
    calculate_market_cap_weights,
    calculate_multipliers_for_target_weights,
    calculate_inverse_volatility_weights,
)
from .volatility_service import volatility_service
```

**Import fixes in `composition_calculator.py`:**
- Change `from app.db import get_market_session` → Remove. Refactor internal helper `_fetch_coin_data()` to accept a `market_db` session parameter instead of opening its own session
- Change `from app.services.index.weight_calculator import ...` → `from traedx_common.index.weight_calculator import ...`
- Change `from app.services.index.volatility_service import ...` → `from traedx_common.index.volatility_service import ...`

**Import fixes in `asset_metadata_service.py`:**
- Change `from app.db import get_market_session` → Remove. Refactor all functions to accept `market_db` session parameter
- Keep `from traedx_common import ...` as-is

**Import fixes in `volatility_service.py`:**
- Change `from app.db import ...` → Remove. Accept session parameter

**Import fixes in weight_methods:**
- No `app.*` imports — already self-contained (uses only `traedx_common` and relative imports)
- Change `from .protocol import ...` to stay as relative imports (they're within common now)

**Update `services/common/traedx_common/__init__.py`:**
Add index composition exports.

### Step 1.6: Update Index Service Imports

After moving to common, update index-service to import from `traedx_common` instead of local modules:

**Search and replace across all files in `services/index/app/`:**
```
from app.services.security import get_event_signing_service
→ from traedx_common import create_event_signing_service
  (and create instance: signing_service = create_event_signing_service(settings.event_signing_secret))

from app.services.security import EventSigningService
→ from traedx_common import EventSigningService

from app.services.trading.execution_guard import execution_guard
→ from traedx_common import ExecutionGuard
  (and create instance with signing service dependency)

from app.services.orders import order_verification_service
→ from traedx_common import OrderVerificationService

from app.utils import require_user_id, optional_user_id, require_admin_user, is_public_user
→ from traedx_common import require_user_id, optional_user_id, require_admin_user, is_public_user

from app.utils import encrypt_secret, decrypt_secret
→ from traedx_common import encrypt_secret, decrypt_secret

from app.infrastructure.notifications import notification_hub, NotificationEvent
→ from traedx_common.infrastructure.notifications import NotificationEvent
  (notification_hub instance created per-service)

from app.services.index import calculate_index_composition, ...
→ from traedx_common.index import calculate_index_composition, ...
```

### Verification

```bash
cd services/index && python -c "from app.main import create_app; print('OK')"
# All imports should resolve
# Run any existing tests
```

---

## STAGE 2: CREATE SERVICE SCAFFOLDS

**Goal**: Create empty service directories with FastAPI app, config, DB connection, Dockerfile.
**Dependencies**: Stage 1
**Risk**: Low (new files only)
**Can parallelize**: All 3 scaffolds are independent.

### Context for sub-agents

Each scaffold follows the EXACT same pattern as the existing index-service:
- `app/main.py` — FastAPI factory with lifespan
- `app/config.py` — Settings extending TraeDXBaseSettings
- `app/db/connection.py` — DatabaseManager setup
- `app/__init__.py`, `app/routes/__init__.py`, `app/services/__init__.py`, `app/schemas/__init__.py`
- `Dockerfile.local` — Copy from index, change port
- `requirements.txt` — Subset of index dependencies

### Stage 2a: Portfolio Service Scaffold

```bash
mkdir -p services/portfolio-service/app/{routes,services,schemas,infrastructure,clients,utils,db}
touch services/portfolio-service/app/__init__.py
touch services/portfolio-service/app/routes/__init__.py
touch services/portfolio-service/app/services/__init__.py
touch services/portfolio-service/app/schemas/__init__.py
touch services/portfolio-service/app/utils/__init__.py
touch services/portfolio-service/app/infrastructure/__init__.py
touch services/portfolio-service/app/clients/__init__.py
touch services/portfolio-service/app/db/__init__.py
```

**Create `services/portfolio-service/app/config.py`:**
```python
from pydantic import Field
from traedx_common import TraeDXBaseSettings


class Settings(TraeDXBaseSettings):
    user_data_db_url: str = Field(..., alias="USER_DATA_DB_URL")
    market_data_db_url: str = Field(..., alias="MARKET_DATA_DB_URL")
    trade_executor_url: str = Field("http://localhost:8000", alias="TRADE_EXECUTOR_URL")
    master_aes_key: str = Field(..., alias="MASTER_AES_KEY")
    event_signing_secret: str = Field(..., alias="EVENT_SIGNING_SECRET")
    traedx_builder_address: str | None = Field(None, alias="TRAEDX_BUILDER_ADDRESS")
    traedx_builder_fee_bps: int = Field(10, alias="TRAEDX_BUILDER_FEE_BPS")
    partial_fill_max_retries: int = Field(3, alias="PARTIAL_FILL_MAX_RETRIES")
    partial_fill_retry_delay_seconds: float = Field(2.0, alias="PARTIAL_FILL_RETRY_DELAY_SECONDS")
    partial_fill_complete_threshold: float = Field(0.99, alias="PARTIAL_FILL_COMPLETE_THRESHOLD")
    pushover_app_token: str | None = Field(None, alias="PUSHOVER_APP_TOKEN")


settings = Settings()
```

**Create `services/portfolio-service/app/db/connection.py`:**
Copy exact pattern from `services/index/app/db/connection.py` — read it first, then replicate with `from app.config import settings`.

**Create `services/portfolio-service/app/main.py`:**
FastAPI factory with:
- CORS, RequestContextMiddleware, InternalAuthMiddleware, CompressionMiddleware
- `set_builder_config(settings.traedx_builder_address, settings.traedx_builder_fee_bps)` on startup
- Route registration for portfolio routes (will be populated in Stage 3)
- Internal route registration for `/internal/*` endpoints
- Health endpoint

**Create `services/portfolio-service/Dockerfile.local`:**
Copy from `services/index/Dockerfile.local`, change port to 8002.

**Create `services/portfolio-service/requirements.txt`:**
Copy from `services/index/requirements.txt` (same deps — needs cryptography for encryption, eth-account for agent wallet).

### Stage 2b: Order Lifecycle Service Scaffold

```bash
mkdir -p services/order-lifecycle/app/{routes,services,schemas,infrastructure,utils,db}
mkdir -p services/order-lifecycle/app/routes/internal
touch services/order-lifecycle/app/__init__.py
touch services/order-lifecycle/app/routes/__init__.py
touch services/order-lifecycle/app/routes/internal/__init__.py
touch services/order-lifecycle/app/services/__init__.py
touch services/order-lifecycle/app/schemas/__init__.py
touch services/order-lifecycle/app/utils/__init__.py
touch services/order-lifecycle/app/infrastructure/__init__.py
touch services/order-lifecycle/app/db/__init__.py
```

**Create `services/order-lifecycle/app/config.py`:**
```python
from pydantic import Field
from traedx_common import TraeDXBaseSettings


class Settings(TraeDXBaseSettings):
    user_data_db_url: str = Field(..., alias="USER_DATA_DB_URL")
    market_data_db_url: str = Field(..., alias="MARKET_DATA_DB_URL")
    event_signing_secret: str = Field(..., alias="EVENT_SIGNING_SECRET")
    portfolio_service_url: str = Field("http://localhost:8002", alias="PORTFOLIO_SERVICE_URL")
    # No MASTER_AES_KEY — this service never encrypts/decrypts


settings = Settings()
```

**Create `services/order-lifecycle/app/db/connection.py`:**
Same pattern as portfolio-service.

**Create `services/order-lifecycle/app/main.py`:**
FastAPI factory with:
- CORS, RequestContextMiddleware, InternalAuthMiddleware, CompressionMiddleware
- TWAP orphan recovery on startup (moved from index-service)
- Route registration for order routes
- Internal route registration for `/internal/*`

**Create `services/order-lifecycle/Dockerfile.local`:**
Copy from index, change port to 8004.

**Create `services/order-lifecycle/requirements.txt`:**
Subset of index deps — no numpy, no scipy (weight methods not needed). Needs cryptography only if order_verification does crypto (check — it delegates to traedx_common, so probably not needed).

### Stage 2c: Analytics Service Scaffold

```bash
mkdir -p services/analytics-service/app/{routes,services,schemas,db}
touch services/analytics-service/app/__init__.py
touch services/analytics-service/app/routes/__init__.py
touch services/analytics-service/app/services/__init__.py
touch services/analytics-service/app/schemas/__init__.py
touch services/analytics-service/app/db/__init__.py
```

**Create `services/analytics-service/app/config.py`:**
```python
from pydantic import Field
from traedx_common import TraeDXBaseSettings


class Settings(TraeDXBaseSettings):
    user_data_db_url: str = Field(..., alias="USER_DATA_DB_URL")
    market_data_db_url: str = Field(..., alias="MARKET_DATA_DB_URL")
    # No secrets — analytics is read-only


settings = Settings()
```

**Create other files:** Same pattern, minimal. No infrastructure, no clients, no utils beyond auth.

**Create `services/analytics-service/Dockerfile.local`:**
Copy from index, change port to 8003.

**Create `services/analytics-service/requirements.txt`:**
Lightest: no cryptography, no eth-account, no numpy, no scipy.

---

## STAGE 3: PORTFOLIO SERVICE MIGRATION

**Goal**: Copy all portfolio/trading/account/agent/notification code from index-service to portfolio-service.
**Dependencies**: Stages 1, 2a
**Risk**: HIGH — largest file move, most interdependent imports
**Cannot parallelize with**: Stages 4, 5 (shared __init__.py files)

### CRITICAL CONTEXT FOR SUB-AGENT

The Portfolio Service owns:
1. **Trade execution pipeline**: portfolio_executor → batch_trade_executor → trade_executor_client → HTTP to trade-executor
2. **Position state**: portfolio.positions JSONB, position tracking, PnL
3. **Account operations**: dashboard, balance, sync, settings, kelly
4. **Agent wallets**: generate, store encrypted, approve on Hyperliquid
5. **Notifications**: hub routing, pushover, in-app center
6. **Security**: execution_guard verification before every trade, event signing for TRADE_EXECUTED/POSITION_CLOSED events

The Portfolio Service also exposes NEW internal endpoints for Order Lifecycle Service to call:
- `POST /internal/execute-adjustment` — wraps portfolio_executor.execute_portfolio_adjustment()
- `POST /internal/execute-close` — wraps close_position_service.close_portfolio()
- `POST /internal/execute-partial-close` — wraps partial_close_service.execute_partial_close()

### Files to READ first (MANDATORY)

```
services/index/app/routes/portfolios.py
services/index/app/routes/account/__init__.py
services/index/app/routes/account/balance.py
services/index/app/routes/account/dashboard.py
services/index/app/routes/account/kelly.py
services/index/app/routes/account/settings.py
services/index/app/routes/account/sync.py
services/index/app/routes/agent.py
services/index/app/routes/notifications.py
services/index/app/routes/in_app_notifications.py
services/index/app/routes/utils.py
services/index/app/services/trading/__init__.py
services/index/app/services/trading/portfolio_executor.py
services/index/app/services/trading/close_position.py
services/index/app/services/trading/modify_position.py
services/index/app/services/trading/partial_close.py
services/index/app/services/trading/position_sync_service.py
services/index/app/services/trading/execution_guard.py
services/index/app/services/trading/basket_validator.py
services/index/app/services/trading/order_validation.py
services/index/app/services/trading/margin_validation.py
services/index/app/services/portfolio/__init__.py
services/index/app/services/portfolio/manager.py
services/index/app/services/portfolio/pnl_calculator.py
services/index/app/services/portfolio/position_tracker.py
services/index/app/services/portfolio/agent_wallet.py
services/index/app/services/hyperliquid/__init__.py
services/index/app/services/hyperliquid/account_service.py
services/index/app/services/in_app_notifications.py
services/index/app/services/audit_service.py
services/index/app/infrastructure/exchange/__init__.py
services/index/app/infrastructure/exchange/trade_builder.py
services/index/app/infrastructure/safety/__init__.py
services/index/app/infrastructure/safety/circuit_breaker.py
services/index/app/infrastructure/safety/task_safety.py
services/index/app/clients/__init__.py
services/index/app/clients/trade_executor_client.py
services/index/app/clients/trade_executor_adapter.py
services/index/app/schemas/portfolio.py
services/index/app/schemas/account_positions.py
services/index/app/schemas/exit_orders.py
services/index/app/schemas/orders.py (for ExitOrderTriggerResult used by partial_close)
services/index/app/utils/encryption.py
services/index/app/utils/helpers.py
services/index/app/utils/tradingview.py
services/index/app/utils/parallel_users.py
```

### Step 3.1: Copy Route Files

```bash
SRC=services/index/app
DST=services/portfolio-service/app

# Portfolio CRUD routes
cp $SRC/routes/portfolios.py $DST/routes/portfolios.py

# Account routes (entire directory)
cp -r $SRC/routes/account $DST/routes/account

# Agent wallet routes
cp $SRC/routes/agent.py $DST/routes/agent.py

# Notification routes
cp $SRC/routes/notifications.py $DST/routes/notifications.py
cp $SRC/routes/in_app_notifications.py $DST/routes/in_app_notifications.py

# Shared route utilities
cp $SRC/routes/utils.py $DST/routes/utils.py

# Health route (create new minimal version for this service)
cp $SRC/routes/health.py $DST/routes/health.py

# Admin routes that belong to portfolio domain
mkdir -p $DST/routes/admin
cp $SRC/routes/admin/__init__.py $DST/routes/admin/__init__.py
cp $SRC/routes/admin/audit.py $DST/routes/admin/audit.py
cp $SRC/routes/admin/tasks.py $DST/routes/admin/tasks.py
cp $SRC/routes/admin/notifications.py $DST/routes/admin/notifications.py
cp $SRC/routes/admin/serializers.py $DST/routes/admin/serializers.py
cp $SRC/routes/admin/database.py $DST/routes/admin/database.py
```

### Step 3.2: Copy Service Files

```bash
# Trading services (entire directory)
cp -r $SRC/services/trading $DST/services/trading

# Portfolio services (entire directory)
cp -r $SRC/services/portfolio $DST/services/portfolio

# Hyperliquid account service
cp -r $SRC/services/hyperliquid $DST/services/hyperliquid

# In-app notifications service
cp $SRC/services/in_app_notifications.py $DST/services/in_app_notifications.py

# Audit service
cp $SRC/services/audit_service.py $DST/services/audit_service.py
```

### Step 3.3: Copy Infrastructure Files

```bash
# Exchange infrastructure
cp -r $SRC/infrastructure/exchange $DST/infrastructure/exchange

# Safety infrastructure (circuit breaker, task safety)
cp -r $SRC/infrastructure/safety $DST/infrastructure/safety

# Pricing infrastructure (index interpolator)
cp -r $SRC/infrastructure/pricing $DST/infrastructure/pricing
```

### Step 3.4: Copy Client Files

```bash
# Trade executor client + adapter
cp -r $SRC/clients $DST/clients
```

### Step 3.5: Copy Schema Files

```bash
cp $SRC/schemas/portfolio.py $DST/schemas/portfolio.py
cp $SRC/schemas/account_positions.py $DST/schemas/account_positions.py
cp $SRC/schemas/exit_orders.py $DST/schemas/exit_orders.py
cp $SRC/schemas/orders.py $DST/schemas/orders.py
# orders.py is needed for ExitOrderTriggerResult, LimitOrderResponse used by routes/utils.py
```

### Step 3.6: Copy Utility Files

```bash
cp $SRC/utils/helpers.py $DST/utils/helpers.py
cp $SRC/utils/tradingview.py $DST/utils/tradingview.py
cp $SRC/utils/parallel_users.py $DST/utils/parallel_users.py
```

### Step 3.7: Copy Middleware

```bash
mkdir -p $DST/middleware
cp $SRC/middleware/__init__.py $DST/middleware/__init__.py
cp $SRC/middleware/feature_gate.py $DST/middleware/feature_gate.py
```

### Step 3.8: Fix All Imports

After copying, the `from app.*` imports will still work because the directory structure is mirrored. The main changes needed are for modules that moved to `traedx_common` in Stage 1:

**In ALL copied files, search and replace:**

```
from app.services.security import get_event_signing_service
→ from app.services import get_event_signing_service
  (create a local factory in services/__init__.py that wraps traedx_common)

from app.services.index import calculate_index_composition, fetch_coin_map, ...
→ from traedx_common.index import calculate_index_composition, fetch_coin_map, ...

from app.utils import require_user_id, optional_user_id, require_admin_user
→ from traedx_common import require_user_id, optional_user_id, require_admin_user

from app.infrastructure.notifications import notification_hub, NotificationEvent
→ from app.infrastructure.notifications import NotificationEvent
  (notification_hub created as singleton in app/infrastructure/notifications/__init__.py)
```

**Create `services/portfolio-service/app/services/__init__.py`:**
Re-export only portfolio-domain services:
```python
from app.services.trading import (
    portfolio_executor, close_position_service, modify_position_service,
    position_sync_service, margin_validation_service,
    validate_basket, check_basket_validity_with_prices,
)
from app.services.portfolio import (
    portfolio_manager_service, agent_wallet_service,
)
# ... etc (read the original __init__.py and keep only portfolio-relevant exports)
```

**Create `services/portfolio-service/app/infrastructure/notifications/__init__.py`:**
```python
from traedx_common.infrastructure.notifications import NotificationEvent
from traedx_common.infrastructure.notifications.hub import NotificationHub
from app.config import settings

notification_hub = NotificationHub(master_aes_key=settings.master_aes_key)
```

### Step 3.9: Create Internal Execution Endpoints

Create `services/portfolio-service/app/routes/internal/__init__.py` and endpoint files.

These are NEW routes that wrap the existing execution services for Order Lifecycle Service to call:

**`POST /internal/execute-adjustment`** — wraps `portfolio_executor.execute_portfolio_adjustment()`
**`POST /internal/execute-close`** — wraps `close_position_service.close_portfolio()`
**`POST /internal/execute-partial-close`** — wraps `partial_close_service.execute_partial_close()`

Each endpoint:
1. Accepts JSON body with parameters (portfolio_id, user_id, capital, trigger_type, etc.)
2. Opens DB session
3. Calls the corresponding service
4. Returns execution result as JSON
5. Protected by `InternalAuthMiddleware` (X-Internal-Service-Key)

**IMPORTANT**: Read `portfolio_executor.execute_portfolio_adjustment()` signature carefully. The internal endpoint must accept ALL parameters that callers need (capital, direction, trigger_type, append_positions, skip_sync_check, etc.).

### Step 3.10: Update main.py Route Registration

Wire up all routes in `services/portfolio-service/app/main.py`:
```python
# User-facing
api_router.include_router(portfolios.router, prefix="/portfolios")
api_router.include_router(account.router, prefix="/account")
api_router.include_router(agent.router, prefix="/agent")
api_router.include_router(notifications.router, prefix="/notifications")
api_router.include_router(in_app_notifications.router, prefix="/in-app-notifications")

# Admin
admin_router.include_router(admin.router)

# Internal (service-to-service)
app.include_router(internal.router, prefix="/internal")
```

### Verification

```bash
cd services/portfolio-service
python -c "from app.main import create_app; print('OK')"
# Verify all imports resolve
# Verify health endpoint returns 200
```

---

## STAGE 4: ORDER LIFECYCLE SERVICE MIGRATION

**Goal**: Copy all order/TWAP/scaled-entry/limit/exit-order/approval code to order-lifecycle service.
**Dependencies**: Stages 1, 2b, 3 (needs Portfolio Service internal endpoints defined)
**Risk**: HIGH — complex cross-service integration

### CRITICAL CONTEXT FOR SUB-AGENT

The Order Lifecycle Service:
1. Creates orders (writes Portfolio records to shared DB)
2. Manages TWAP/scaled-entry state machines (twap_config, scaled_entry_config JSONB)
3. Exposes /internal/* endpoints for order-service to call
4. When trades need executing, calls Portfolio Service via HTTP (NOT trade-executor directly)
5. Signs events with EventSigningService (from traedx_common)
6. Verifies EIP-712 signatures via OrderVerificationService (from traedx_common)

**KEY CHANGE**: The internal endpoints (twap_execution, limit_orders, scaled_entry, exit_orders) currently call `portfolio_executor.execute_portfolio_adjustment()` directly. In the new architecture, they call Portfolio Service's `/internal/execute-adjustment` via HTTP instead.

This means:
- Create an `InternalServiceClient` for Portfolio Service in this service
- Replace `portfolio_executor.execute_portfolio_adjustment(...)` calls with HTTP POST to Portfolio Service
- The response format must match what portfolio_executor returns

### Files to READ first (MANDATORY)

```
services/index/app/routes/orders.py
services/index/app/routes/twap.py
services/index/app/routes/scaled_entry.py
services/index/app/routes/order_approval.py
services/index/app/routes/internal/__init__.py
services/index/app/routes/internal/limit_orders.py
services/index/app/routes/internal/twap_execution.py
services/index/app/routes/internal/twap_pause.py
services/index/app/routes/internal/twap_background.py
services/index/app/routes/internal/twap_helpers.py
services/index/app/routes/internal/scaled_entry.py
services/index/app/routes/internal/exit_orders.py
services/index/app/services/orders/__init__.py
services/index/app/services/orders/order_creator.py
services/index/app/services/orders/order_verification_service.py
services/index/app/services/orders/twap_lifecycle.py
services/index/app/services/orders/scaled_entry/__init__.py
services/index/app/services/orders/scaled_entry/service.py
services/index/app/services/orders/scaled_entry/helpers.py
services/index/app/services/orders/scaled_entry/queries.py
services/index/app/services/orders/scaled_entry/level_management.py
services/index/app/services/orders/scaled_entry/level_triggering.py
services/index/app/services/orders/scaled_entry/order_creation.py
services/index/app/services/orders/scaled_entry/order_management.py
services/index/app/services/orders/scaled_entry/crash_recovery.py
services/index/app/schemas/orders.py
services/index/app/schemas/scaled_entry.py
```

### Step 4.1: Copy Route Files

```bash
SRC=services/index/app
DST=services/order-lifecycle/app

# User-facing order routes
cp $SRC/routes/orders.py $DST/routes/orders.py
cp $SRC/routes/twap.py $DST/routes/twap.py
cp $SRC/routes/scaled_entry.py $DST/routes/scaled_entry.py
cp $SRC/routes/order_approval.py $DST/routes/order_approval.py

# Internal routes (entire directory)
cp -r $SRC/routes/internal $DST/routes/internal

# Route utilities (subset needed)
cp $SRC/routes/utils.py $DST/routes/utils.py

# Health route
cp $SRC/routes/health.py $DST/routes/health.py
```

### Step 4.2: Copy Service Files

```bash
# Orders services (entire directory including scaled_entry/)
cp -r $SRC/services/orders $DST/services/orders
```

### Step 4.3: Copy Schema Files

```bash
cp $SRC/schemas/orders.py $DST/schemas/orders.py
cp $SRC/schemas/scaled_entry.py $DST/schemas/scaled_entry.py
cp $SRC/schemas/exit_orders.py $DST/schemas/exit_orders.py
cp $SRC/schemas/portfolio.py $DST/schemas/portfolio.py
# portfolio.py needed for response types used in TWAP/order routes
```

### Step 4.4: Copy Infrastructure (subset)

```bash
# Safety infrastructure (circuit breaker needed for check_before_trade)
mkdir -p $DST/infrastructure/safety
cp $SRC/infrastructure/safety/__init__.py $DST/infrastructure/safety/__init__.py
cp $SRC/infrastructure/safety/circuit_breaker.py $DST/infrastructure/safety/circuit_breaker.py
cp $SRC/infrastructure/safety/task_safety.py $DST/infrastructure/safety/task_safety.py
```

### Step 4.5: Create Portfolio Service Client

Create `services/order-lifecycle/app/clients/portfolio_service_client.py`:

```python
from traedx_common import InternalServiceClient, get_logger
from app.config import settings

logger = get_logger(__name__)


class PortfolioServiceClient:
    def __init__(self):
        self._client = InternalServiceClient(
            base_url=settings.portfolio_service_url,
            service_name="order-lifecycle",
            timeout=120.0,
        )

    async def execute_adjustment(
        self,
        portfolio_id: str,
        user_id: str,
        capital: float,
        trigger_type: str,
        append_positions: bool = False,
        skip_sync_check: bool = False,
    ) -> dict:
        response = await self._client.post(
            "/internal/execute-adjustment",
            json={
                "portfolio_id": portfolio_id,
                "user_id": user_id,
                "capital": capital,
                "trigger_type": trigger_type,
                "append_positions": append_positions,
                "skip_sync_check": skip_sync_check,
            },
        )
        return response.json()

    async def execute_close(self, portfolio_id: str, user_id: str, force: bool = False) -> dict:
        response = await self._client.post(
            "/internal/execute-close",
            json={"portfolio_id": portfolio_id, "user_id": user_id, "force": force},
        )
        return response.json()

    async def execute_partial_close(
        self,
        portfolio_id: str,
        user_id: str,
        exit_order_id: str,
        current_market_cap: float,
    ) -> dict:
        response = await self._client.post(
            "/internal/execute-partial-close",
            json={
                "portfolio_id": portfolio_id,
                "user_id": user_id,
                "exit_order_id": exit_order_id,
                "current_market_cap": current_market_cap,
            },
        )
        return response.json()


portfolio_service_client = PortfolioServiceClient()
```

### Step 4.6: Fix Internal Route Imports

**This is the KEY change.** The internal routes currently call `portfolio_executor` directly. They must now call `portfolio_service_client` instead.

In `routes/internal/limit_orders.py`:
```python
# OLD:
from app.services.trading import portfolio_executor
result = await portfolio_executor.execute_portfolio_adjustment(db=db, ...)

# NEW:
from app.clients.portfolio_service_client import portfolio_service_client
result = await portfolio_service_client.execute_adjustment(
    portfolio_id=portfolio.portfolio_id,
    user_id=portfolio.user_id,
    capital=float(triggered_capital),
    trigger_type="limit_order",
)
```

In `routes/internal/twap_execution.py`:
```python
# OLD:
result = await portfolio_executor.execute_portfolio_adjustment(
    db=db, ..., append_positions=not is_first_slice, skip_sync_check=True,
)

# NEW:
result = await portfolio_service_client.execute_adjustment(
    portfolio_id=portfolio.portfolio_id,
    user_id=portfolio.user_id,
    capital=float(capital_for_slice),
    trigger_type="twap_slice",
    append_positions=not is_first_slice,
    skip_sync_check=True,
)
```

In `routes/internal/scaled_entry.py`:
```python
# OLD:
result = await portfolio_executor.execute_portfolio_adjustment(db=db, ...)

# NEW:
result = await portfolio_service_client.execute_adjustment(...)
```

In `routes/internal/exit_orders.py`:
```python
# OLD:
result = await partial_close_service.execute_partial_close(db=db, ...)

# NEW:
result = await portfolio_service_client.execute_partial_close(
    portfolio_id=portfolio.portfolio_id,
    user_id=portfolio.user_id,
    exit_order_id=exit_order_id,
    current_market_cap=float(current_market_cap),
)
```

**IMPORTANT**: The response format from Portfolio Service internal endpoints must match what the calling code expects. Read the current return types carefully and ensure the HTTP responses serialize/deserialize correctly.

### Step 4.7: Fix Other Imports

```
from app.services.trading import portfolio_executor → REMOVE (no longer needed)
from app.services.trading import position_sync_service → REMOVE or read from shared DB
from app.services.index import ... → from traedx_common.index import ...
from app.services.security import ... → from traedx_common import ...
from app.utils import require_user_id → from traedx_common import require_user_id
from app.infrastructure.notifications import ... → from traedx_common.infrastructure.notifications import ...
```

**Note**: Order Lifecycle Service still reads/writes Portfolio records directly in the shared DB (for order creation, TWAP config updates, status transitions). It does NOT go through Portfolio Service for DB operations — only for trade execution.

### Step 4.8: Move TWAP Recovery to This Service

The TWAP orphan recovery logic currently in `index-service/app/main.py` lifespan belongs here:
```python
# In order-lifecycle/app/main.py lifespan:
from app.routes.internal.twap_background import recover_orphaned_twap_orders
recovered = await recover_orphaned_twap_orders()
```

### Verification

```bash
cd services/order-lifecycle
python -c "from app.main import create_app; print('OK')"
```

---

## STAGE 5: ANALYTICS SERVICE MIGRATION

**Goal**: Copy analytics/trade-replay/calendar-notes code to analytics-service.
**Dependencies**: Stages 1, 2c
**Risk**: LOW — cleanest domain boundary, fewest cross-dependencies

### Files to Copy

```bash
SRC=services/index/app
DST=services/analytics-service/app

# Routes
cp $SRC/routes/analytics.py $DST/routes/analytics.py
cp $SRC/routes/calendar_notes.py $DST/routes/calendar_notes.py

# Services
cp -r $SRC/services/analytics $DST/services/analytics

# Schemas
cp $SRC/schemas/analytics.py $DST/schemas/analytics.py
cp $SRC/schemas/trade_replay.py $DST/schemas/trade_replay.py
cp $SRC/schemas/calendar_notes.py $DST/schemas/calendar_notes.py

# Middleware (feature gate for subscription tiers)
mkdir -p $DST/middleware
cp $SRC/middleware/__init__.py $DST/middleware/__init__.py
cp $SRC/middleware/feature_gate.py $DST/middleware/feature_gate.py
```

### Import Fixes

```
from app.services.index import calculate_index_composition
→ from traedx_common.index import calculate_index_composition

from app.routes.utils import get_index_for_user
→ Duplicate this small function locally (15 lines, queries Index ORM model)

from app.utils import require_user_id
→ from traedx_common import require_user_id
```

### Verification

```bash
cd services/analytics-service
python -c "from app.main import create_app; print('OK')"
```

---

## STAGE 6: INDEX SERVICE CLEANUP

**Goal**: Remove all moved files from index-service, update init files.
**Dependencies**: Stages 3, 4, 5

### Files to DELETE from `services/index/app/`

**Routes (moved to Portfolio Service):**
```bash
rm services/index/app/routes/portfolios.py
rm -r services/index/app/routes/account
rm services/index/app/routes/agent.py
rm services/index/app/routes/notifications.py
rm services/index/app/routes/in_app_notifications.py
```

**Routes (moved to Order Lifecycle Service):**
```bash
rm services/index/app/routes/orders.py
rm services/index/app/routes/twap.py
rm services/index/app/routes/scaled_entry.py
rm services/index/app/routes/order_approval.py
rm -r services/index/app/routes/internal
```

**Routes (moved to Analytics Service):**
```bash
rm services/index/app/routes/analytics.py
rm services/index/app/routes/calendar_notes.py
```

**Services (moved to Portfolio Service):**
```bash
rm -r services/index/app/services/trading
rm -r services/index/app/services/portfolio
rm -r services/index/app/services/hyperliquid
rm services/index/app/services/in_app_notifications.py
rm services/index/app/services/audit_service.py
```

**Services (moved to Order Lifecycle Service):**
```bash
rm -r services/index/app/services/orders
```

**Services (moved to Analytics Service):**
```bash
rm -r services/index/app/services/analytics
```

**Services (moved to traedx_common):**
```bash
rm -r services/index/app/services/security
```

**Infrastructure (moved to Portfolio Service or traedx_common):**
```bash
rm -r services/index/app/infrastructure/notifications
rm -r services/index/app/infrastructure/safety
rm -r services/index/app/infrastructure/exchange
```

**Clients (moved to Portfolio Service):**
```bash
rm -r services/index/app/clients
```

**Schemas (moved):**
```bash
rm services/index/app/schemas/portfolio.py
rm services/index/app/schemas/orders.py
rm services/index/app/schemas/scaled_entry.py
rm services/index/app/schemas/exit_orders.py
rm services/index/app/schemas/account_positions.py
rm services/index/app/schemas/analytics.py
rm services/index/app/schemas/trade_replay.py
rm services/index/app/schemas/calendar_notes.py
```

**Utils (moved to traedx_common):**
```bash
rm services/index/app/utils/auth.py
rm services/index/app/utils/encryption.py
```

### Update `services/index/app/routes/__init__.py`

Keep ONLY:
```python
from fastapi import APIRouter
from app.routes import health, market_data, public, indices, share

api_router = APIRouter()
api_router.include_router(indices.router, prefix="/indices")
api_router.include_router(share.router, prefix="/share")

admin_router = APIRouter()
# Keep only market_data, ingest_control, cron_supply_control admin routes
```

### Update `services/index/app/services/__init__.py`

Keep ONLY index-domain exports:
```python
from app.services.index import (
    CoinData, TARGET_COUNT, calculate_index_composition, ...
)
from app.services.landing_stats import landing_stats_service
```

Wait — the composition functions moved to traedx_common. So index-service's `services/index/` directory now re-exports from common:
```python
from traedx_common.index import (
    CoinData, TARGET_COUNT, calculate_index_composition, ...
)
```

### Update `services/index/app/schemas/__init__.py`

Keep ONLY: `IndexCreate`, `IndexResponse`, `CoinResponse`, `LandingPageStatsResponse`, `PublicStatsResponse`

### Update `services/index/app/main.py`

Remove:
- TWAP orphan recovery (moved to order-lifecycle)
- Route registrations for moved routes
- Builder config init (moved to portfolio-service)

Keep:
- System index seeding
- Composition scheduler (daily 00:15, 00:45)
- Health endpoint
- Index/share/market-data/public routes

### Update `services/index/app/config.py`

Remove:
- `trade_executor_url` (moved to portfolio-service)
- `master_aes_key` (moved to portfolio-service)
- `event_signing_secret` (moved to portfolio/order-lifecycle)
- `partial_fill_*` settings (moved to portfolio-service)
- `traedx_builder_address`, `traedx_builder_fee_bps` (moved to portfolio-service)

Keep:
- `user_data_db_url`, `market_data_db_url`, `redis_url`
- `seeder_*` settings
- `cors_origins`, `environment`, `log_level`

### Verification

```bash
cd services/index
grep -r "from app.services.trading" . # Should return 0 results
grep -r "from app.services.portfolio" . # Should return 0 results
grep -r "from app.services.orders" . # Should return 0 results
grep -r "from app.services.analytics" . # Should return 0 results
python -c "from app.main import create_app; print('OK')"
```

---

## STAGE 7: GATEWAY + ORDER-SERVICE UPDATES

**Can parallelize**: 7a and 7b are independent.
**Dependencies**: Stage 6

### Stage 7a: API Gateway

**Read first:**
```
services/api-gateway/app/interfaces/routes/proxy.py
services/api-gateway/app/config.py
```

**Update `config.py`:** Add:
```python
portfolio_service_url: str = Field("http://localhost:8002", alias="PORTFOLIO_SERVICE_URL")
order_lifecycle_service_url: str = Field("http://localhost:8004", alias="ORDER_LIFECYCLE_SERVICE_URL")
analytics_service_url: str = Field("http://localhost:8003", alias="ANALYTICS_SERVICE_URL")
```

**Update `proxy.py`:** Replace catch-all `/api/{path:path}` with path-specific routing:

```python
# Index Service routes
@router.api_route("/api/indices/{path:path}", ...) → index_service
@router.api_route("/api/indices", ...) → index_service
@router.api_route("/api/share/{path:path}", ...) → index_service
@router.api_route("/api/market-data/{path:path}", ...) → index_service
@router.api_route("/api/public/{path:path}", ...) → index_service

# Portfolio Service routes
@router.api_route("/api/portfolios/{path:path}", ...) → portfolio_service
@router.api_route("/api/portfolios", ...) → portfolio_service
@router.api_route("/api/account/{path:path}", ...) → portfolio_service
@router.api_route("/api/agent/{path:path}", ...) → portfolio_service
@router.api_route("/api/notifications/{path:path}", ...) → portfolio_service
@router.api_route("/api/in-app-notifications/{path:path}", ...) → portfolio_service

# Order Lifecycle Service routes
@router.api_route("/api/orders/{path:path}", ...) → order_lifecycle_service
@router.api_route("/api/orders", ...) → order_lifecycle_service
@router.api_route("/api/twap/{path:path}", ...) → order_lifecycle_service
@router.api_route("/api/twap", ...) → order_lifecycle_service
@router.api_route("/api/scaled-entry/{path:path}", ...) → order_lifecycle_service
@router.api_route("/api/order-approval/{path:path}", ...) → order_lifecycle_service

# Analytics Service routes
@router.api_route("/api/analytics/{path:path}", ...) → analytics_service
@router.api_route("/api/calendar-notes/{path:path}", ...) → analytics_service

# Fallback
@router.api_route("/api/{path:path}", ...) → index_service
```

### Stage 7b: Order-Service

**Read first:**
```
services/order-service/app/config.py
services/order-service/app/clients/portfolio_api_client.py
```

**Update `config.py`:**
```python
# OLD:
index_service_url: str = Field("http://localhost:8000", alias="INDEX_SERVICE_URL")

# NEW:
order_lifecycle_service_url: str = Field("http://localhost:8004", alias="ORDER_LIFECYCLE_SERVICE_URL")
```

**Update `portfolio_api_client.py`:**
Change base URL from `settings.index_service_url` to `settings.order_lifecycle_service_url`. The `/internal/*` endpoint paths stay identical.

---

## STAGE 8: DOCKER COMPOSE + DEPLOYMENT

**Dependencies**: Stage 7

### Add to `docker-compose.hl.yml`:

```yaml
# Portfolio Service
portfolio-service:
  build:
    context: .
    dockerfile: services/portfolio-service/Dockerfile.local
  container_name: traedx-portfolio-hlb
  environment:
    <<: *common-env
    MASTER_AES_KEY: ${MASTER_AES_KEY:-MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=}
    EVENT_SIGNING_SECRET: ${EVENT_SIGNING_SECRET:-...}
    TRADE_EXECUTOR_URL: http://trade-executor:8000
    PUSHOVER_APP_TOKEN: ${PUSHOVER_APP_TOKEN:-}
    CORS_ORIGINS: "*"
  ports:
    - "8202:8002"
  depends_on:
    market-db-hlb: { condition: service_healthy }
    user-db-hlb: { condition: service_healthy }
    redis-hlb: { condition: service_healthy }
    trade-executor: { condition: service_started }
  restart: unless-stopped
  healthcheck:
    <<: *healthcheck-defaults
    test: ["CMD", "curl", "-f", "http://localhost:8002/health"]

# Order Lifecycle Service
order-lifecycle:
  build:
    context: .
    dockerfile: services/order-lifecycle/Dockerfile.local
  container_name: traedx-order-lifecycle-hlb
  environment:
    <<: *common-env
    EVENT_SIGNING_SECRET: ${EVENT_SIGNING_SECRET:-...}
    PORTFOLIO_SERVICE_URL: http://portfolio-service:8002
    CORS_ORIGINS: "*"
  ports:
    - "8204:8004"
  depends_on:
    market-db-hlb: { condition: service_healthy }
    user-db-hlb: { condition: service_healthy }
    redis-hlb: { condition: service_healthy }
    portfolio-service: { condition: service_healthy }
  restart: unless-stopped
  healthcheck:
    <<: *healthcheck-defaults
    test: ["CMD", "curl", "-f", "http://localhost:8004/health"]

# Analytics Service
analytics-service:
  build:
    context: .
    dockerfile: services/analytics-service/Dockerfile.local
  container_name: traedx-analytics-hlb
  environment:
    <<: *common-env
    CORS_ORIGINS: "*"
  ports:
    - "8203:8003"
  depends_on:
    market-db-hlb: { condition: service_healthy }
    user-db-hlb: { condition: service_healthy }
    redis-hlb: { condition: service_healthy }
  restart: unless-stopped
  healthcheck:
    <<: *healthcheck-defaults
    test: ["CMD", "curl", "-f", "http://localhost:8003/health"]
```

### Update existing services:

**api-gateway:** Add env vars:
```yaml
PORTFOLIO_SERVICE_URL: http://portfolio-service:8002
ORDER_LIFECYCLE_SERVICE_URL: http://order-lifecycle:8004
ANALYTICS_SERVICE_URL: http://analytics-service:8003
```
Add `depends_on` for all 3 new services.

**order-service:** Change:
```yaml
# OLD:
INDEX_SERVICE_URL: http://index-service:8000
# NEW:
ORDER_LIFECYCLE_SERVICE_URL: http://order-lifecycle:8004
```
Update `depends_on` to depend on `order-lifecycle` instead of `index-service`.

**index-service:** Remove env vars:
- `MASTER_AES_KEY`, `EVENT_SIGNING_SECRET`, `TRADE_EXECUTOR_URL`, `PUSHOVER_APP_TOKEN`

---

## VERIFICATION CHECKLIST

After ALL stages complete:

### Service Startup
- [ ] Index Service starts, `/health` returns 200
- [ ] Portfolio Service starts, `/health` returns 200
- [ ] Order Lifecycle Service starts, `/health` returns 200
- [ ] Analytics Service starts, `/health` returns 200

### Import Integrity
```bash
grep -r "from app.services.trading" services/index/ # 0 results
grep -r "from app.services.portfolio" services/index/ # 0 results
grep -r "from app.services.orders" services/index/ # 0 results
grep -r "from app.services.analytics" services/index/ # 0 results
grep -r "from app.services.index" services/portfolio-service/ # 0 results (uses traedx_common.index)
grep -r "from app.services.index" services/order-lifecycle/ # 0 results
grep -r "from app.clients.trade_executor" services/order-lifecycle/ # 0 results (uses portfolio_service_client)
```

### Functional Tests
- [ ] Gateway routes to correct service for ALL endpoint paths
- [ ] Frontend works unchanged (all API paths preserved)
- [ ] Open portfolio via market order (Portfolio Service)
- [ ] Close portfolio (Portfolio Service)
- [ ] Modify portfolio size + TP/SL (Portfolio Service)
- [ ] Create limit order (Order Lifecycle Service)
- [ ] Create TWAP order (Order Lifecycle Service)
- [ ] Create scaled entry order (Order Lifecycle Service)
- [ ] TWAP slice execution: order-service → Order Lifecycle → Portfolio Service
- [ ] Limit order trigger: order-service → Order Lifecycle → Portfolio Service
- [ ] Exit order trigger: order-service → Order Lifecycle → Portfolio Service
- [ ] TWAP pause/resume/cancel (Order Lifecycle Service)
- [ ] Position sync (Portfolio Service)
- [ ] Account dashboard (Portfolio Service)
- [ ] Performance stats (Analytics Service)
- [ ] Trade replay (Analytics Service)
- [ ] Calendar notes (Analytics Service)
- [ ] Agent wallet enable/revoke (Portfolio Service)
- [ ] Notifications fire for trading events
- [ ] Event signing works in both Portfolio and Order Lifecycle services
- [ ] ExecutionGuard blocks tampered portfolios
- [ ] Composition rebalance works (Index Service → Portfolio Service internal)
- [ ] System index seeding works (Index Service)
- [ ] Admin routes work for each service's domain

### Security Verification
- [ ] EIP-712 signatures verified at order creation (Order Lifecycle)
- [ ] HMAC server signatures on all events (both services)
- [ ] ExecutionGuard blocks unsigned ORDER_CREATED events (Portfolio Service)
- [ ] Execution count tracking works for TWAP slices
- [ ] No MASTER_AES_KEY in index-service or order-lifecycle
- [ ] No EVENT_SIGNING_SECRET in analytics-service

---

## POST-SPLIT SERVICE SIZES

| Service | LOC | Responsibility |
|---------|-----|---------------|
| **Index Service** | ~8,500 | Index CRUD, composition, weights, market data, system indices |
| **Portfolio Service** | ~12,000 | Portfolios, trade execution, account, sync, notifications |
| **Order Lifecycle Service** | ~10,500 | Orders, TWAP, scaled entry, exit orders, approval |
| **Analytics Service** | ~6,700 | Performance stats, trade replay, calendar notes |
| Order Service | ~2,700 | Background order condition evaluation (URL change only) |
| Trade Executor | ~2,500 | Exchange trade execution (unchanged) |
| API Gateway | ~1,000 | Routing proxy (path-based routing added) |
| Auth Service | ~1,800 | Authentication (unchanged) |
| Market Data | ~3,000 | Chart candle data (unchanged) |
| Common | ~17,000 | Shared ORM, utilities (additions from Stage 1) |

---

## FAILURE DOMAIN ANALYSIS

| If this crashes... | What breaks | What still works |
|---|---|---|
| Index Service | Index CRUD, composition updates | All trading, orders, analytics |
| Portfolio Service | Trade execution, account ops | Order creation (DB write), analytics, index management |
| Order Lifecycle Service | Automated orders pause | Manual open/close/modify, analytics, index management |
| Analytics Service | Stats and replay | All trading and order operations |
| Order Service | No trigger detection | Manual trading, existing positions unaffected |

**Key win**: A bug in TWAP orchestration cannot take down manual portfolio operations. A notification system crash cannot prevent trade execution.
