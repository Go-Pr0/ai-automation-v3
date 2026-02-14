# In-Memory Market Data Architecture Plan (REVISED)

> **Last Updated:** After comprehensive 6-agent analysis + Railway platform research
> **Status:** Ready for implementation

---

## Executive Summary

This plan eliminates the **8-second bucket transition delay** by adding an **in-memory cache** to the market-data service. The cache receives instant updates via **Redis Pub/Sub** from the ingest-worker, ensuring `/live` and `/chunks` endpoints always return current data.

**Key Decisions:**
- Keep HTTP polling (not WebSocket/SSE) due to Railway platform constraints
- Cache **4 months of data** by default (~700 MB for 100 symbols)
- Configurable via `CANDLE_STORE_DAYS` environment variable (2 weeks for testing)
- Graceful startup: service responds immediately, warms up in background

---

## Problem Statement

### The 8-Second Freeze

When a chart bucket completes (e.g., 10:15 → 10:30 on a 15-minute chart):

1. Frontend detects the bucket change via timestamp
2. Frontend WAITS 8 seconds before refetching historical data
3. During this time, the chart appears frozen

**Why the delay exists:**
```
Ingest Worker batches DB writes: 10 candles OR 5 seconds (whichever first)
When bucket transitions, old bucket data might not be in DB yet
Without delay → query returns incomplete data → phantom low wicks
```

**Current code** (`useLive.ts:35`):
```typescript
const BUCKET_TRANSITION_REFETCH_DELAY_MS = 8000
```

### Root Cause

The delay exists because the **frontend queries the DATABASE** for historical data, but the **database write is batched**.

**Solution:** Query an **in-memory cache** instead. The cache is updated **instantly** via Pub/Sub, so there's no batch delay.

---

## Architecture Overview

### Current Flow (Has 8-Second Delay)

```
┌─────────────────┐
│  Hyperliquid WS │
└────────┬────────┘
         │
         ▼
┌─────────────────────────────────────────────────────────────┐
│  Ingest Worker                                              │
│  • Receives 1-second candles                                │
│  • Writes to Redis immediately (3 keys per symbol)          │
│  • Batches DB writes (10 candles OR 5 seconds)             │
└─────────────────────────────────────────────────────────────┘
         │                              │
         │ Instant                      │ Batched (5s delay)
         ▼                              ▼
┌─────────────────┐            ┌─────────────────┐
│     Redis       │            │   TimescaleDB   │
│  candle:*:live  │            │  market_candles │
│  price:*        │            │  (hypertable)   │
│  supply:*       │            └────────┬────────┘
└─────────────────┘                     │
         │                              │
         │ Live candle only             │ Historical queries
         ▼                              ▼
┌─────────────────────────────────────────────────────────────┐
│  Market-Data Service                                        │
│  • /live → Redis (current candle only)                     │
│  • /chunks → Database (SLOW, waits for batch)              │
│  • /range → Database                                        │
└─────────────────────────────────────────────────────────────┘
         │
         │ Polling (1 second)
         ▼
┌─────────────────────────────────────────────────────────────┐
│  Frontend                                                   │
│  • Polls /live every 1 second                              │
│  • On bucket change: WAIT 8 SECONDS, then fetch /chunks    │
└─────────────────────────────────────────────────────────────┘
```

### New Flow (No Delay)

```
┌─────────────────┐
│  Hyperliquid WS │
└────────┬────────┘
         │
         ▼
┌─────────────────────────────────────────────────────────────┐
│  Ingest Worker (ENHANCED)                                   │
│  • Receives 1-second candles                                │
│  • Writes to Redis immediately (unchanged)                  │
│  • Batches DB writes (unchanged)                           │
│  • NEW: PUBLISH to "candle:updates" channel (instant!)     │
└─────────────────────────────────────────────────────────────┘
         │              │                    │
         │ Keys         │ Batch              │ Pub/Sub (INSTANT)
         ▼              ▼                    ▼
┌──────────────┐  ┌──────────────┐  ┌───────────────────────────┐
│    Redis     │  │ TimescaleDB  │  │  "candle:updates" channel │
│   (keys)     │  │  (archive)   │  │  → market-data subscribes │
└──────────────┘  └──────────────┘  └───────────────────────────┘
                                             │
                                             │ Instant updates
                                             ▼
┌─────────────────────────────────────────────────────────────┐
│  Market-Data Service (ENHANCED)                             │
│  ┌───────────────────────────────────────────────────────┐ │
│  │  IN-MEMORY CANDLE STORE (NEW)                         │ │
│  │  • 7 days of 1-minute candles per symbol (~40 MB)     │ │
│  │  • Loaded from DB on startup                          │ │
│  │  • Updated instantly via Pub/Sub subscriber           │ │
│  │  • NumPy arrays for fast aggregation                  │ │
│  └───────────────────────────────────────────────────────┘ │
│                                                             │
│  • /live → In-memory (instant, no DB)                      │
│  • /chunks → In-memory for recent, DB for old              │
│  • /range → In-memory for recent, DB for old               │
└─────────────────────────────────────────────────────────────┘
         │
         │ Polling (1 second, unchanged)
         ▼
┌─────────────────────────────────────────────────────────────┐
│  Frontend (MINIMAL CHANGES)                                 │
│  • Polls /live every 1 second (unchanged)                  │
│  • On bucket change: fetch /chunks IMMEDIATELY (no wait!)  │
│  • Remove 8-second cooldown constant                       │
└─────────────────────────────────────────────────────────────┘
```

---

## Why NOT WebSocket/SSE

### Railway Platform Constraints

| Constraint | Impact |
|------------|--------|
| **No sticky sessions** | WebSocket/SSE reconnections go to random replica |
| **5-minute HTTP timeout** | SSE connections forcibly terminated |
| **Round-robin load balancing** | Each reconnect loses state |

**Source:** [Railway Scaling Docs](https://docs.railway.com/reference/scaling)

### Bottom Line

WebSocket/SSE would require:
- All replicas subscribe to Redis Pub/Sub
- Stateless connection design
- Client-side reconnection handling
- Same complexity as polling + cache, with MORE edge cases

**Polling + in-memory cache solves the actual problem (8-second delay) without platform limitations.**

---

## Detailed Component Design

### 1. Ingest Worker: Add Pub/Sub Publisher

**File:** `services/ingest-worker/app/domains/live_price_writer.py`

**Current behavior:**
- Writes 3 Redis keys per candle update
- No Pub/Sub publishing

**New behavior:**
- Same 3 Redis key writes (unchanged)
- ALSO publish to `candle:updates` channel

**Message format:**
```python
{
    "symbol": "BTC",
    "timestamp": 1706745600000,  # Unix ms
    "price": 43270.5,
    "supply": 21000000.0,
    "mcap": 908685000000.0,
    "confirm": false  # True when candle closes (timestamp changes)
}
```

**Code changes:**

```python
# Add to live_price_writer.py

CANDLE_UPDATES_CHANNEL = "candle:updates"

async def update_candle_and_price(
    self,
    symbol: str,
    kline: KlineMessage,
    supply: float
) -> bool:
    # Existing writes (unchanged)
    candle_ok = await self.update_live_candle(symbol, kline, supply)
    price_ok = await self.update_last_known_price(symbol, kline.close)
    supply_ok = await self.update_last_known_supply(symbol, supply)

    # NEW: Publish to Pub/Sub channel for instant updates
    await self._publish_candle_update(symbol, kline, supply)

    return candle_ok and price_ok and supply_ok

async def _publish_candle_update(
    self,
    symbol: str,
    kline: KlineMessage,
    supply: float,
) -> None:
    """Publish candle update for instant cache updates."""
    mcap = kline.close * supply
    message = json.dumps({
        "symbol": symbol,
        "timestamp": kline.timestamp,
        "price": kline.close,
        "supply": supply,
        "mcap": mcap,
        "confirm": kline.confirm,
    })
    await self._redis.publish(CANDLE_UPDATES_CHANNEL, message)
```

### 2. Market-Data Service: In-Memory Candle Store

**New file:** `services/market-data/app/domains/candle_store.py`

**Purpose:**
- Store 7 days of 1-minute candles per symbol in NumPy arrays
- Subscribe to Redis Pub/Sub for instant updates
- Provide fast aggregation for index calculations

**Key features:**
- Ring buffer design (fixed memory, old data automatically evicted)
- LOCF gap-filling (same logic as current SQL queries)
- Candle continuity (open = previous close)
- OHLC bounds validation (high >= open, low <= open)
- Multiplier support for custom index weights
- **Configurable duration** via environment variable
- **Graceful startup** with DB fallback while cache warms

**Memory requirements by duration:**
```python
# Per candle: 5 fields × 8 bytes = 40 bytes
# Per symbol per day: 24 × 60 × 40 = ~57.6 KB

# 2 weeks (testing):   100 symbols = ~80 MB,  200 symbols = ~160 MB
# 1 month:             100 symbols = ~170 MB, 200 symbols = ~340 MB
# 4 months (default):  100 symbols = ~700 MB, 200 symbols = ~1.4 GB
# 1 year:              100 symbols = ~2.1 GB, 200 symbols = ~4.2 GB
```

**Environment configuration:**
```bash
# Testing/Staging: 2 weeks
CANDLE_STORE_DAYS=14

# Production: 4 months (default)
CANDLE_STORE_DAYS=120

# Extended coverage: 6 months
CANDLE_STORE_DAYS=180
```

**Core class structure:**

```python
import numpy as np
from datetime import datetime, timedelta, timezone
from typing import Optional
import asyncio
import json

from redis.asyncio import Redis
from traedx_common import get_logger

logger = get_logger(__name__)

CANDLE_DTYPE = np.dtype([
    ('timestamp', 'int64'),
    ('open', 'float64'),
    ('high', 'float64'),
    ('low', 'float64'),
    ('close', 'float64'),
])

MINUTES_PER_DAY = 24 * 60
CANDLE_UPDATES_CHANNEL = "candle:updates"

# Default: 4 months (120 days) - configurable via CANDLE_STORE_DAYS env var
DEFAULT_STORE_DAYS = int(os.getenv("CANDLE_STORE_DAYS", "120"))


class CandleStore:
    """
    In-memory candle storage with NumPy arrays.

    Features:
    - Ring buffer per symbol (fixed memory)
    - Instant updates via Redis Pub/Sub
    - LOCF gap-filling for missing data
    - Candle continuity (open = prev close)
    - Fast NumPy aggregation for index queries
    - Configurable duration via CANDLE_STORE_DAYS env var
    - Graceful startup with DB fallback while warming
    """

    def __init__(self, redis_client: Redis, duration_days: int = DEFAULT_STORE_DAYS):
        self._redis = redis_client
        self._duration_days = duration_days
        self._duration_minutes = duration_days * MINUTES_PER_DAY
        self._candles: dict[str, np.ndarray] = {}
        self._write_index: dict[str, int] = {}
        self._subscriber_task: Optional[asyncio.Task] = None
        self._update_callbacks: list[callable] = []

        # Warm-up state: service starts immediately, cache loads in background
        self._is_warm = False
        self._warmup_progress = 0.0  # 0.0 to 1.0

    async def start(self, symbols: list[str]) -> None:
        """Initialize store and start Pub/Sub listener."""
        for symbol in symbols:
            self._candles[symbol] = np.zeros(self._duration_minutes, dtype=CANDLE_DTYPE)
            self._write_index[symbol] = 0

        # Start Pub/Sub listener immediately (catches new data during warmup)
        self._subscriber_task = asyncio.create_task(self._pubsub_listener())

        logger.info(
            "CandleStore started: %d symbols, %d days (%d minutes)",
            len(symbols), self._duration_days, self._duration_minutes
        )

    async def start_warmup(self, db_pool) -> None:
        """Start background warmup - call after start()."""
        asyncio.create_task(self._load_historical_background(db_pool))

    async def stop(self) -> None:
        """Stop Pub/Sub listener."""
        if self._subscriber_task:
            self._subscriber_task.cancel()

    @property
    def is_warm(self) -> bool:
        """True when cache is fully loaded and ready."""
        return self._is_warm

    @property
    def warmup_progress(self) -> float:
        """Progress from 0.0 to 1.0 during warmup."""
        return self._warmup_progress

    async def _load_historical_background(self, db_pool) -> None:
        """
        Load historical data without blocking startup.

        Service can serve requests from DB while this runs.
        Once complete, queries use the fast in-memory cache.
        """
        logger.info("Starting cache warmup: loading %d days of data...", self._duration_days)
        start_time = datetime.now()

        try:
            symbols = list(self._candles.keys())
            for i, symbol in enumerate(symbols):
                await self._load_symbol_history(db_pool, symbol)
                self._warmup_progress = (i + 1) / len(symbols)

                if (i + 1) % 10 == 0:
                    logger.info("Warmup progress: %d/%d symbols (%.0f%%)",
                               i + 1, len(symbols), self._warmup_progress * 100)

            elapsed = (datetime.now() - start_time).total_seconds()
            self._is_warm = True
            logger.info("Cache warmup complete! %d symbols loaded in %.1f seconds",
                       len(symbols), elapsed)

        except Exception as e:
            logger.error("Cache warmup failed: %s", e)
            # Service continues working with DB fallback

    async def _load_symbol_history(self, db_pool, symbol: str) -> None:
        """Load historical candles for one symbol from database."""
        # Query DB for 1-minute candles
        # Fill the ring buffer
        pass  # Implementation details below

    async def _pubsub_listener(self) -> None:
        """Listen for candle updates via Redis Pub/Sub."""
        pubsub = self._redis.pubsub()
        await pubsub.subscribe(CANDLE_UPDATES_CHANNEL)

        async for message in pubsub.listen():
            if message["type"] != "message":
                continue
            try:
                data = json.loads(message["data"])
                await self._handle_update(data)
            except Exception as e:
                logger.error("Error handling Pub/Sub message: %s", e)

    async def _handle_update(self, data: dict) -> None:
        """Handle incoming candle update."""
        symbol = data.get("symbol")
        if symbol not in self._candles:
            return

        # Update ring buffer
        # Notify any registered callbacks
        pass  # Implementation details in full plan

    def get_candles(
        self,
        symbol: str,
        start_ms: int,
        end_ms: int,
    ) -> np.ndarray:
        """Get candles for a symbol within time range."""
        # Fast NumPy slicing
        pass

    def aggregate_index(
        self,
        symbols: list[str],
        multipliers: dict[str, float],
        interval_ms: int,
        start_ms: int,
        end_ms: int,
    ) -> np.ndarray:
        """
        Aggregate multiple symbols into index candles.

        CRITICAL: Must implement:
        1. LOCF for missing data (same as SQL locf())
        2. Candle continuity (open = previous close)
        3. OHLC bounds (high >= open, low <= open)
        4. Multiplier weighting
        """
        pass  # Implementation details in full plan
```

### 3. Market-Data Service: Updated Endpoints

**File:** `services/market-data/app/interfaces/routes/charts.py`

**Changes:**
- Inject `CandleStore` as dependency
- Use store for recent data, DB for old data
- Keep response shapes identical (no frontend API changes)

**Decision logic (with warmup fallback):**
```python
async def get_index_chart_chunks(
    symbols: list[str],
    interval: str,
    chunk_index: int,
    multipliers: Optional[dict],
    candle_store: CandleStore,  # NEW dependency
    historical_query: HistoricalChartQuery,
) -> ChunkResponse:

    # Calculate time range for this chunk
    chunk_end, chunk_start = calculate_chunk_bounds(interval, chunk_index)

    # During warmup, fall back to database
    if not candle_store.is_warm:
        logger.debug("Cache warming up (%.0f%%), using DB fallback",
                    candle_store.warmup_progress * 100)
        candles = await historical_query.get_index_candles_chunk(
            symbols, interval, chunk_index, multipliers
        )
        return ChunkResponse(candles=candles, ...)

    # Determine data source based on time range
    store_oldest = candle_store.get_oldest_timestamp()

    if chunk_start >= store_oldest:
        # Recent data: use in-memory store (FAST, no batch delay!)
        candles = candle_store.aggregate_index(
            symbols, multipliers, interval, chunk_start, chunk_end
        )
    else:
        # Old data (beyond cache duration): fall back to database
        candles = await historical_query.get_index_candles_chunk(
            symbols, interval, chunk_index, multipliers
        )

    return ChunkResponse(candles=candles, ...)
```

**Health endpoint enhancement:**
```python
@router.get("/health")
async def health(candle_store: CandleStore = Depends(get_candle_store)):
    return {
        "status": "healthy",
        "cache": {
            "is_warm": candle_store.is_warm,
            "warmup_progress": candle_store.warmup_progress,
            "duration_days": candle_store._duration_days,
        }
    }
```

### 4. Frontend: Remove 8-Second Cooldown

**File:** `services/frontend/src/domains/trading/hooks/useLive.ts`

**Change:** Remove or drastically reduce the delay

```typescript
// BEFORE
const BUCKET_TRANSITION_REFETCH_DELAY_MS = 8000

// AFTER (can be 0 or small value for safety margin)
const BUCKET_TRANSITION_REFETCH_DELAY_MS = 100  // Just enough for network latency
```

**Why this works:**
- Cache is updated via Pub/Sub (instant)
- `/chunks` queries cache (no batch delay)
- Refetch immediately returns correct data

---

## Implementation Phases

### Phase 1: Add Pub/Sub Publisher (1-2 days)

**Scope:** Ingest Worker only

**Changes:**
1. Add `_publish_candle_update()` method to `LivePriceWriter`
2. Call it from `update_candle_and_price()`
3. No subscribers yet - messages published but not consumed

**Verification:**
- Monitor Redis Pub/Sub: `redis-cli SUBSCRIBE candle:updates`
- Confirm messages arrive with correct format
- No impact on existing functionality

**Files:**
- `services/ingest-worker/app/domains/live_price_writer.py`

### Phase 2: Add In-Memory Store (3-5 days)

**Scope:** Market-Data Service

**Changes:**
1. Create `CandleStore` class with configurable duration
2. Add Pub/Sub subscriber
3. Implement background warmup with DB fallback
4. Keep existing DB queries working (parallel path)

**Configuration:**
```bash
# For testing (fast startup, low memory)
CANDLE_STORE_DAYS=14

# For production (full coverage)
CANDLE_STORE_DAYS=120
```

**New endpoints (temporary, for testing):**
- `GET /v2/chunks` - Uses in-memory store
- `GET /v2/live` - Uses in-memory store
- `GET /health` - Shows warmup progress

**Verification:**
- Compare `/v2/` vs `/` responses (should match exactly)
- Monitor memory usage (~80 MB for 2 weeks, ~700 MB for 4 months)
- Test startup behavior: service responds immediately, warms up in background
- Test Pub/Sub updates arrive during warmup
- Verify warmup progress in /health endpoint

**Files:**
- `services/market-data/app/domains/candle_store.py` (NEW)
- `services/market-data/app/config.py` (add CANDLE_STORE_DAYS)
- `services/market-data/app/main.py` (initialize store, start warmup)
- `services/market-data/app/interfaces/routes/charts.py` (add v2 endpoints)

### Phase 3: Switchover (1-2 days)

**Scope:** Market-Data Service + Frontend

**Changes:**
1. Route `/chunks` and `/live` to use store (with DB fallback)
2. Reduce frontend cooldown to 100ms
3. Monitor for issues

**Verification:**
- Full E2E testing
- Performance benchmarks
- Error rate monitoring

**Files:**
- `services/market-data/app/interfaces/routes/charts.py`
- `services/frontend/src/domains/trading/hooks/useLive.ts`

### Phase 4: Cleanup (1 day)

**Scope:** All

**Changes:**
1. Remove `/v2/` test endpoints
2. Remove 8-second cooldown constant entirely (or leave at 100ms)
3. Update documentation

---

## Critical Implementation Details

### LOCF (Last Observation Carried Forward)

The current system has 3 LOCF layers. The in-memory store must replicate this:

1. **Per-symbol gap filling:** If a symbol has no data for a minute, use last known value
2. **Redis LOCF fallback:** If live candle expires, use `price:*:last_known × supply:*`
3. **Current bucket LOCF:** For current bucket, carry forward from before bucket start

**Implementation:**
```python
def _apply_locf(self, symbol: str, candles: np.ndarray) -> np.ndarray:
    """Fill gaps with last observation carried forward."""
    last_known = None
    for i, candle in enumerate(candles):
        if candle['close'] == 0:
            if last_known is not None:
                candles[i] = last_known
        else:
            last_known = candle
    return candles
```

### Candle Continuity

Every candle's `open` must equal the previous candle's `close`:

```python
def _ensure_continuity(self, candles: np.ndarray) -> np.ndarray:
    """Ensure open = previous close for visual continuity."""
    for i in range(1, len(candles)):
        candles[i]['open'] = candles[i-1]['close']

    # First candle uses its actual open (or close if no data)
    if len(candles) > 0 and candles[0]['open'] == 0:
        candles[0]['open'] = candles[0]['close']

    return candles
```

### OHLC Bounds Validation

High must be >= open AND close. Low must be <= open AND close:

```python
def _validate_ohlc_bounds(self, candles: np.ndarray) -> np.ndarray:
    """Ensure valid OHLC bounds."""
    for candle in candles:
        candle['high'] = max(candle['high'], candle['open'], candle['close'])
        candle['low'] = min(candle['low'], candle['open'], candle['close'])
        if candle['low'] <= 0:
            candle['low'] = min(candle['open'], candle['close'])
    return candles
```

### Supply Multiplier Support

Some coins (SHIB1000, 1000PEPE) have price multipliers. The ingest worker already handles this via `adjusted_supply = supply / multiplier`. The Pub/Sub message contains the adjusted mcap.

---

## Memory and Performance

### Memory Usage

| Environment | Duration | 100 Symbols | 200 Symbols | Startup Time |
|-------------|----------|-------------|-------------|--------------|
| **Testing** | 2 weeks | ~80 MB | ~160 MB | ~5-10 sec |
| **Staging** | 2 weeks | ~80 MB | ~160 MB | ~5-10 sec |
| **Production** | 4 months | ~700 MB | ~1.4 GB | ~30-60 sec |
| Extended | 6 months | ~1 GB | ~2 GB | ~60-90 sec |

**Default:** 4 months (120 days) - covers 99% of user queries while keeping memory reasonable.

**Configuration:**
```bash
# Set via environment variable
CANDLE_STORE_DAYS=14   # Testing: 2 weeks
CANDLE_STORE_DAYS=120  # Production: 4 months (default)
CANDLE_STORE_DAYS=180  # Extended: 6 months
```

### Query Performance Comparison

| Query Type | Current (DB) | New (Memory) | Speedup |
|------------|--------------|--------------|---------|
| /live | 50-100ms | 1-5ms | 10-50x |
| /chunks (recent) | 100-500ms | 5-20ms | 10-25x |
| /chunks (old) | 100-500ms | 100-500ms | 1x (DB fallback) |

### Bucket Transition Delay

| Metric | Current | New |
|--------|---------|-----|
| Delay | 8000ms | ~100ms |
| User Experience | Frozen chart | Instant update |

---

## Risk Mitigation

| Risk | Mitigation |
|------|------------|
| Memory exhaustion | Ring buffer with fixed size (configurable days), monitoring alerts |
| Data inconsistency | DB remains authoritative, periodic sync validation |
| Pub/Sub message loss | Redis Pub/Sub is at-most-once; hourly full sync from DB |
| Startup delay | Async warmup in background; serve from DB until cache warm |
| Store crashes | Automatic restart, reload from DB |
| Long warmup (4 months) | Service responds immediately using DB fallback; warmup progress exposed via /health |
| Deployment interrupts warmup | Pub/Sub listener catches new data during warmup; no data loss |

---

## Startup Behavior (Warmup)

### Timeline

```
0s      Service starts
        ├─ Pub/Sub listener starts (catches new data immediately)
        ├─ /health returns { is_warm: false, warmup_progress: 0.0 }
        └─ All requests fall back to database

0-60s   Background warmup loading from database
        ├─ /health returns { is_warm: false, warmup_progress: 0.5 }
        └─ Requests still use database (no delay for users)

60s     Warmup complete
        ├─ /health returns { is_warm: true, warmup_progress: 1.0 }
        └─ Requests now use fast in-memory cache ⚡
```

### Warmup Times by Configuration

| Duration | 100 Symbols | 200 Symbols |
|----------|-------------|-------------|
| 2 weeks | ~5-10 sec | ~10-20 sec |
| 4 months | ~30-60 sec | ~60-120 sec |
| 6 months | ~60-90 sec | ~90-180 sec |

### Key Behaviors

1. **Service responds immediately** - No waiting for warmup
2. **DB fallback during warmup** - Users don't notice any difference
3. **Pub/Sub catches new data** - No missed updates during warmup
4. **Progress visible in /health** - Monitor warmup status
5. **Seamless transition** - Switch to cache happens automatically

---

## What Stays the Same

### Frontend
- Polling interval (1 second)
- API response shapes
- KLineChart integration
- AbortController pattern
- OHLC validation (50% spread check)

### Ingest Worker
- Hyperliquid WebSocket subscription
- Redis key writes (3 keys per symbol)
- DB batch writes (10 candles OR 5 seconds)
- Supply cache and multiplier handling

### API Gateway
- HTTP proxy pattern
- 60-second timeout
- No WebSocket support (not needed)

### Trade-Replay Domain
- Completely isolated, no changes needed
- Uses lightweight-charts (different library)
- Embedded candles in API response

### Performance Domain
- Completely isolated, no changes needed
- Historical data only

---

## Files Summary

### New Files
| File | Purpose |
|------|---------|
| `services/market-data/app/domains/candle_store.py` | In-memory NumPy candle storage |

### Modified Files
| File | Changes |
|------|---------|
| `services/ingest-worker/app/domains/live_price_writer.py` | Add Pub/Sub publish |
| `services/market-data/app/config.py` | Add CANDLE_STORE_DAYS setting |
| `services/market-data/app/main.py` | Initialize CandleStore, start warmup |
| `services/market-data/app/interfaces/routes/charts.py` | Use store for queries, add warmup fallback |
| `services/frontend/src/domains/trading/hooks/useLive.ts` | Remove 8s cooldown |

### No Changes Needed
- `services/api-gateway/*` - Keep as HTTP proxy
- `services/frontend/src/domains/trade-replay/*` - Isolated
- `services/frontend/src/domains/performance/*` - Isolated
- `services/ingest-worker/app/domains/candle_db_writer.py` - Unchanged

---

## Success Criteria

1. **8-second delay eliminated:** Bucket transitions feel instant
2. **Data accuracy maintained:** In-memory results match DB results exactly
3. **Memory stable:** ~80 MB (testing) or ~700 MB (production), no unexpected growth
4. **Performance improved:** /live and /chunks 10x faster for recent data
5. **No regressions:** Trade-replay and performance domains unaffected
6. **Graceful startup:** Service responds immediately, warms up in background
7. **Configurable:** CANDLE_STORE_DAYS environment variable works correctly

---

## Appendix A: Corrected Assumptions from Original Plan

| Original Assumption | Actual Code / Decision | Impact |
|---------------------|------------------------|--------|
| Batch size: 100 candles | 10 candles | More frequent DB writes |
| Polling: 1000ms | 1000ms (configurable) | Correct |
| Redis has full OHLC | Only mcap_close | Must reconstruct OHLC |
| No existing Pub/Sub | Supply channel exists | Can follow pattern |
| WebSocket viable | Railway doesn't support | Keep polling |
| Cache duration: 7 days | **4 months (configurable)** | Covers 99% of user queries |
| Startup: blocking | **Background warmup** | Service responds immediately |

## Appendix B: Railway Platform Constraints

- **No sticky sessions:** Connections round-robin to replicas
- **5-minute HTTP timeout:** Long connections terminated
- **50 replica limit:** Sufficient for most use cases
- **Private networking:** IPv4/IPv6, works for Redis Pub/Sub

## Appendix C: Redis Key Reference

| Key Pattern | TTL | Purpose |
|-------------|-----|---------|
| `candle:{symbol}:live` | 10 min | Live candle JSON |
| `price:{symbol}:last_known` | None | LOCF price fallback |
| `supply:{symbol}` | None | LOCF supply fallback |
| **NEW** Pub/Sub `candle:updates` | N/A | Instant cache updates |
