# Hybrid Backfill System: Hyperliquid + Bybit

## Overview

Implement a hybrid backfill system that intelligently uses **Hyperliquid for recent data** (~4500 1-minute candles / ~3 days) and **Bybit for older historical data**. This solves the Hyperliquid API limitation of only providing the most recent ~5000 candles.

## User Decisions Applied

| Decision | Choice |
|----------|--------|
| Data cutoff strategy | Candle-count based (~4500 from Hyperliquid first) |
| Source tracking | Yes - add `data_source` column to `market_candles` |
| Overwrite policy | Never overwrite Hyperliquid data with Bybit |
| Symbol scope | All symbols automatically (with symbol mapping) |
| Bybit client | Copy from TraeDX branch |

## Architecture

```
┌─────────────────────────────────────────────────────────────────────────┐
│                         HYBRID BACKFILL FLOW                             │
└─────────────────────────────────────────────────────────────────────────┘

                              ┌─────────────────┐
                              │  BackfillService │
                              │  (orchestrator)  │
                              └────────┬────────┘
                                       │
                    ┌──────────────────┼──────────────────┐
                    │                  │                  │
                    ▼                  ▼                  ▼
            ┌───────────────┐  ┌─────────────┐  ┌──────────────┐
            │  GapDetector  │  │SupplyCache  │  │SymbolMapper  │
            │ (find missing)│  │ (mcap calc) │  │ (BTC→BTCUSDT)│
            └───────────────┘  └─────────────┘  └──────────────┘
                                       │
                                       ▼
                         ┌─────────────────────────┐
                         │   HybridExchangeClient   │
                         │   (source selection)     │
                         └────────────┬────────────┘
                                      │
                    ┌─────────────────┴─────────────────┐
                    │                                   │
                    ▼                                   ▼
        ┌───────────────────────┐         ┌───────────────────────┐
        │ HyperliquidRestClient │         │   BybitRestClient     │
        │ (recent ~4500 candles)│         │ (older history)       │
        │ Symbol: "BTC"         │         │ Symbol: "BTCUSDT"     │
        │ Limit: 5000 candles   │         │ Limit: 1000/request   │
        └───────────────────────┘         └───────────────────────┘
                    │                                   │
                    └─────────────────┬─────────────────┘
                                      │
                                      ▼
                         ┌─────────────────────────┐
                         │     BatchWriter         │
                         │ (upsert with source)    │
                         │ ON CONFLICT DO NOTHING  │
                         │ for Bybit data          │
                         └─────────────────────────┘
                                      │
                                      ▼
                         ┌─────────────────────────┐
                         │    market_candles       │
                         │  + data_source column   │
                         └─────────────────────────┘
```

## Data Flow Logic

```python
def backfill_symbol(symbol, start_date, end_date):
    """
    Hybrid backfill strategy:
    1. Try Hyperliquid first (for up to 4500 candles from now)
    2. If we need older data, use Bybit
    3. Never overwrite existing Hyperliquid data with Bybit
    """

    # Calculate Hyperliquid cutoff (~4500 minutes = ~3.125 days ago)
    HYPERLIQUID_CANDLE_LIMIT = 4500
    hl_cutoff = now - timedelta(minutes=HYPERLIQUID_CANDLE_LIMIT)

    # Phase 1: Fetch from Hyperliquid (recent data)
    if end_date > hl_cutoff:
        hl_start = max(start_date, hl_cutoff)
        hl_candles = hyperliquid_client.fetch(symbol, hl_start, end_date)
        batch_writer.write(hl_candles, source="hyperliquid")  # DO UPDATE

    # Phase 2: Fetch from Bybit (older data)
    if start_date < hl_cutoff:
        bybit_end = min(end_date, hl_cutoff)
        bybit_symbol = symbol_mapper.to_bybit(symbol)  # BTC → BTCUSDT
        bybit_candles = bybit_client.fetch(bybit_symbol, start_date, bybit_end)
        # Normalize symbol back: BTCUSDT → BTC
        for candle in bybit_candles:
            candle.symbol = symbol_mapper.to_internal(candle.symbol)
        batch_writer.write(bybit_candles, source="bybit")  # DO NOTHING on conflict
```

---

## Implementation Stages

### Stage 1: Database Schema Update

**Files to modify:**
- `services/database-schema/schema/002_market_candles.sql`

**Changes:**
```sql
-- Add data_source column to track where candles came from
ALTER TABLE market_candles
ADD COLUMN data_source TEXT DEFAULT 'hyperliquid';

COMMENT ON COLUMN market_candles.data_source IS
    'Data source: hyperliquid (primary) or bybit (fallback for old data)';

-- Add index for source-based queries (optional but useful for debugging)
CREATE INDEX idx_market_candles_source ON market_candles (data_source);
```

**Migration script:** `services/database-schema/migrations/004_add_data_source.sql`

**Dependencies:** None
**Can parallelize with:** None (must be first)

---

### Stage 2: Copy Bybit REST Client

**Files to create:**
- `services/ingest-worker/app/external/bybit_rest_client.py`

**Source:** Copy from `/Users/lampe/Documents/development/projects/TraeDX/services/ingest-worker/app/external/bybit_rest_client.py`

**Modifications needed:**
1. Update imports if any traedx_common paths differ
2. Verify `HistoricalCandle` dataclass matches (it does - identical)
3. Ensure `FetchResult` dataclass matches (it does - identical)

**Dependencies:** None
**Can parallelize with:** Stage 1

---

### Stage 3: Create Symbol Mapper

**Files to create:**
- `services/ingest-worker/app/domains/backfill/symbol_mapper.py`

**Implementation:**
```python
"""
Symbol Mapper for Multi-Exchange Support

Handles translation between:
- Internal format: "BTC", "ETH", "1000PEPE", "SHIB1000"
- Hyperliquid format: Same as internal
- Bybit format: "BTCUSDT", "ETHUSDT", "1000PEPEUSDT", "SHIB1000USDT"
"""

class SymbolMapper:
    """Bidirectional symbol mapping between exchanges."""

    QUOTE_CURRENCY = "USDT"

    @staticmethod
    def to_hyperliquid(internal_symbol: str) -> str:
        """Internal → Hyperliquid (same format)."""
        return internal_symbol

    @staticmethod
    def to_bybit(internal_symbol: str) -> str:
        """Internal → Bybit (add USDT suffix)."""
        if internal_symbol.endswith(SymbolMapper.QUOTE_CURRENCY):
            return internal_symbol
        return f"{internal_symbol}{SymbolMapper.QUOTE_CURRENCY}"

    @staticmethod
    def to_internal(exchange_symbol: str) -> str:
        """Bybit/Exchange → Internal (strip USDT suffix)."""
        if exchange_symbol.endswith(SymbolMapper.QUOTE_CURRENCY):
            return exchange_symbol[:-len(SymbolMapper.QUOTE_CURRENCY)]
        return exchange_symbol

    @staticmethod
    def normalize_candles(candles: List[HistoricalCandle]) -> List[HistoricalCandle]:
        """Normalize candle symbols to internal format."""
        for candle in candles:
            candle.symbol = SymbolMapper.to_internal(candle.symbol)
        return candles
```

**Dependencies:** None
**Can parallelize with:** Stage 1, Stage 2

---

### Stage 4: Create Hybrid Exchange Client

**Files to create:**
- `services/ingest-worker/app/external/hybrid_exchange_client.py`

**Implementation:**
```python
"""
Hybrid Exchange Client

Intelligently routes requests between Hyperliquid and Bybit:
- Hyperliquid: Recent data (last ~4500 1-minute candles)
- Bybit: Older historical data (beyond Hyperliquid limit)
"""

from datetime import datetime, timedelta, timezone
from typing import List, AsyncIterator, Optional
from dataclasses import dataclass

from .exchange_rest_client import ExchangeHistoricalClient as HyperliquidClient
from .bybit_rest_client import BybitHistoricalClient
from ..domains.backfill.symbol_mapper import SymbolMapper

@dataclass
class HybridFetchResult:
    """Result from hybrid fetch with source tracking."""
    candles: List[HistoricalCandle]
    source: str  # "hyperliquid" or "bybit"
    success: bool
    error: Optional[str] = None


class HybridExchangeClient:
    """
    Routes candle requests to appropriate exchange based on time range.

    Strategy:
    - Last ~4500 minutes (~3.125 days): Use Hyperliquid
    - Older data: Use Bybit
    """

    # Conservative limit (Hyperliquid has 5000, we use 4500 for safety margin)
    HYPERLIQUID_CANDLE_LIMIT = 4500

    def __init__(
        self,
        hyperliquid_base_url: str = "https://api.hyperliquid.xyz",
        bybit_base_url: str = "https://api.bybit.com",
        max_concurrent: int = 5,
        requests_per_second: float = 8.0,
        interval: str = "1",
    ):
        self._hl_client = HyperliquidClient(
            base_url=hyperliquid_base_url,
            max_concurrent=max_concurrent,
            requests_per_second=requests_per_second,
            interval=interval,
        )
        self._bybit_client = BybitHistoricalClient(
            base_url=bybit_base_url,
            max_concurrent=max_concurrent,
            requests_per_second=min(requests_per_second, 5.0),  # Bybit more restrictive
            interval=interval,
        )
        self._interval_minutes = int(interval) if interval.isdigit() else 1

    async def connect(self) -> None:
        """Initialize both clients."""
        await self._hl_client.connect()
        await self._bybit_client.connect()

    async def close(self) -> None:
        """Close both clients."""
        await self._hl_client.close()
        await self._bybit_client.close()

    def get_hyperliquid_cutoff(self) -> datetime:
        """Calculate the cutoff time for Hyperliquid data."""
        minutes_back = self.HYPERLIQUID_CANDLE_LIMIT * self._interval_minutes
        return datetime.now(timezone.utc) - timedelta(minutes=minutes_back)

    async def fetch_candles_hybrid(
        self,
        symbol: str,
        start: datetime,
        end: datetime,
    ) -> AsyncIterator[HybridFetchResult]:
        """
        Fetch candles using hybrid strategy.

        Yields HybridFetchResult with source tracking.
        Hyperliquid data comes first (if applicable), then Bybit.
        """
        hl_cutoff = self.get_hyperliquid_cutoff()

        # Phase 1: Fetch from Hyperliquid (recent data)
        if end > hl_cutoff:
            hl_start = max(start, hl_cutoff)
            hl_symbol = SymbolMapper.to_hyperliquid(symbol)

            async for result in self._hl_client.fetch_klines_chunked(hl_symbol, hl_start, end):
                if result.success and result.candles:
                    yield HybridFetchResult(
                        candles=result.candles,
                        source="hyperliquid",
                        success=True,
                    )
                elif not result.success:
                    yield HybridFetchResult(
                        candles=[],
                        source="hyperliquid",
                        success=False,
                        error=result.error,
                    )

        # Phase 2: Fetch from Bybit (older data)
        if start < hl_cutoff:
            bybit_end = min(end, hl_cutoff)
            bybit_symbol = SymbolMapper.to_bybit(symbol)

            async for result in self._bybit_client.fetch_klines_chunked(bybit_symbol, start, bybit_end):
                if result.success and result.candles:
                    # Normalize symbols back to internal format
                    normalized = SymbolMapper.normalize_candles(result.candles)
                    yield HybridFetchResult(
                        candles=normalized,
                        source="bybit",
                        success=True,
                    )
                elif not result.success:
                    yield HybridFetchResult(
                        candles=[],
                        source="bybit",
                        success=False,
                        error=result.error,
                    )
```

**Dependencies:** Stage 2, Stage 3
**Can parallelize with:** None (depends on 2, 3)

---

### Stage 5: Update BatchWriter for Source Tracking

**Files to modify:**
- `services/ingest-worker/app/domains/backfill/batch_writer.py`

**Changes:**

1. **Update `write_candles_with_mcap` signature:**
```python
async def write_candles_with_mcap(
    self,
    candles_with_mcap: List[Tuple[HistoricalCandle, float]],
    source: str = "hyperliquid",  # NEW PARAMETER
) -> WriteResult:
```

2. **Update staging table and insert:**
```python
# Add data_source to staging table
await conn.execute("""
    CREATE TEMP TABLE IF NOT EXISTS candle_staging (
        time TIMESTAMPTZ,
        symbol TEXT,
        open DOUBLE PRECISION,
        high DOUBLE PRECISION,
        low DOUBLE PRECISION,
        close DOUBLE PRECISION,
        volume DOUBLE PRECISION,
        mcap DOUBLE PRECISION,
        data_source TEXT  -- NEW COLUMN
    ) ON COMMIT DELETE ROWS
""")

# Include source in values
values.append((
    candle.timestamp,
    candle.symbol,
    candle.open,
    candle.high,
    candle.low,
    candle.close,
    candle.volume,
    mcap,
    source,  # NEW VALUE
))
```

3. **Add source-aware upsert method:**
```python
async def _write_batch_with_source(
    self,
    conn: asyncpg.Connection,
    values: List[tuple],
    source: str,
) -> Tuple[int, int, List[str]]:
    """Write batch with source-aware conflict handling."""

    # Copy to staging
    await conn.copy_records_to_table(
        "candle_staging",
        records=values,
        columns=["time", "symbol", "open", "high", "low", "close", "volume", "mcap", "data_source"],
    )

    if source == "hyperliquid":
        # Hyperliquid: UPSERT (can overwrite)
        upsert_sql = """
            INSERT INTO market_candles (time, symbol, open, high, low, close, volume, mcap, data_source)
            SELECT time, symbol, open, high, low, close, volume, mcap, data_source
            FROM candle_staging
            ON CONFLICT (time, symbol) DO UPDATE SET
                open = EXCLUDED.open,
                high = EXCLUDED.high,
                low = EXCLUDED.low,
                close = EXCLUDED.close,
                volume = EXCLUDED.volume,
                mcap = EXCLUDED.mcap,
                data_source = EXCLUDED.data_source
        """
    else:
        # Bybit: INSERT ONLY (never overwrite existing data)
        upsert_sql = """
            INSERT INTO market_candles (time, symbol, open, high, low, close, volume, mcap, data_source)
            SELECT time, symbol, open, high, low, close, volume, mcap, data_source
            FROM candle_staging
            ON CONFLICT (time, symbol) DO NOTHING
        """

    result = await conn.execute(upsert_sql)
    # ... parse result for counts
```

**Dependencies:** Stage 1 (needs data_source column)
**Can parallelize with:** Stage 3, Stage 4 (different files)

---

### Stage 6: Update BackfillService to Use Hybrid Client

**Files to modify:**
- `services/ingest-worker/app/domains/backfill/backfill_service.py`

**Changes:**

1. **Replace single client with hybrid client:**
```python
# OLD
from app.external.exchange_rest_client import ExchangeHistoricalClient

# NEW
from app.external.hybrid_exchange_client import HybridExchangeClient
```

2. **Update initialization:**
```python
# OLD (line ~220)
self._rest_client = ExchangeHistoricalClient(
    base_url=self._exchange_base_url,
    ...
)

# NEW
self._hybrid_client = HybridExchangeClient(
    hyperliquid_base_url=self._exchange_base_url,
    bybit_base_url=settings.bybit_rest_url,  # New config
    max_concurrent=self._max_concurrent,
    requests_per_second=self._requests_per_second,
    interval=self._interval,
)
```

3. **Update `_backfill_day` method:**
```python
# OLD (line ~526)
async for result in self._rest_client.fetch_klines_chunked(symbol, day_start, day_end):
    if result.success:
        candles.extend(result.candles)

# NEW
async for result in self._hybrid_client.fetch_candles_hybrid(symbol, day_start, day_end):
    if result.success:
        # Calculate MCAP
        candles_with_mcap = [(c, c.close * adjusted_supply) for c in result.candles]
        # Write with source tracking
        await self._batch_writer.write_candles_with_mcap(
            candles_with_mcap,
            source=result.source,  # "hyperliquid" or "bybit"
        )
```

**Dependencies:** Stage 4, Stage 5
**Can parallelize with:** None (depends on 4, 5)

---

### Stage 7: Update Configuration

**Files to modify:**
- `services/ingest-worker/app/config.py`

**Add new settings:**
```python
# Bybit REST API configuration
bybit_rest_url: str = Field(
    "https://api.bybit.com",
    alias="BYBIT_REST_URL",
    description="Bybit REST API base URL"
)

bybit_requests_per_second: float = Field(
    5.0,
    alias="BYBIT_REQUESTS_PER_SECOND",
    description="Rate limit for Bybit API (more restrictive than Hyperliquid)"
)

# Hybrid backfill configuration
hyperliquid_candle_limit: int = Field(
    4500,
    alias="HYPERLIQUID_CANDLE_LIMIT",
    description="Max candles to fetch from Hyperliquid before falling back to Bybit"
)
```

**Dependencies:** None
**Can parallelize with:** Stage 1, 2, 3

---

### Stage 8: Update Docker Compose

**Files to modify:**
- `docker-compose.klinechart.yml`

**Add environment variables:**
```yaml
ingest-worker-kl:
  environment:
    <<: *common-env
    # ... existing vars ...
    BYBIT_REST_URL: ${BYBIT_REST_URL:-https://api.bybit.com}
    BYBIT_REQUESTS_PER_SECOND: ${BYBIT_REQUESTS_PER_SECOND:-5.0}
    HYPERLIQUID_CANDLE_LIMIT: ${HYPERLIQUID_CANDLE_LIMIT:-4500}
```

**Dependencies:** Stage 7
**Can parallelize with:** None

---

## Parallelization Analysis

```
Stage 1 (Schema) ─────────────────────────────────────┐
                                                       │
Stage 2 (Bybit Client) ──────────────────────────┐    │
                                                  │    │
Stage 3 (Symbol Mapper) ─────────────────────────┤    │
                                                  │    │
Stage 7 (Config) ────────────────────────────────┤    │
                                                  │    │
                                                  ▼    ▼
                                            Stage 4 (Hybrid Client)
                                                  │
                                            Stage 5 (BatchWriter)
                                                  │
                                            Stage 6 (BackfillService)
                                                  │
                                            Stage 8 (Docker)
```

**Can run in parallel:**
- Stage 1, 2, 3, 7 (all independent)

**Must be sequential:**
- Stage 4 depends on Stage 2, 3
- Stage 5 depends on Stage 1
- Stage 6 depends on Stage 4, 5
- Stage 8 depends on Stage 7

---

## Testing Strategy

### Unit Tests

1. **SymbolMapper tests:**
   - `to_bybit("BTC")` → `"BTCUSDT"`
   - `to_bybit("1000PEPE")` → `"1000PEPEUSDT"`
   - `to_internal("BTCUSDT")` → `"BTC"`
   - Round-trip: `to_internal(to_bybit(x))` == `x`

2. **HybridExchangeClient tests:**
   - Request within last 3 days → uses Hyperliquid only
   - Request older than 3 days → uses Bybit only
   - Request spanning cutoff → uses both

3. **BatchWriter tests:**
   - Hyperliquid source → DO UPDATE behavior
   - Bybit source → DO NOTHING behavior
   - Verify data_source column populated

### Integration Tests

1. **Full backfill flow:**
   - Clear database
   - Run backfill for 7+ days
   - Verify Hyperliquid data for recent days
   - Verify Bybit data for older days
   - Verify no overlapping data sources for same candle

2. **Conflict resolution:**
   - Insert Hyperliquid candle
   - Try to insert Bybit candle for same time
   - Verify Hyperliquid data preserved

---

## Rollback Plan

If issues arise:

1. **Remove data_source column:**
   ```sql
   ALTER TABLE market_candles DROP COLUMN data_source;
   ```

2. **Revert to single client:**
   - Restore original `backfill_service.py`
   - Remove hybrid client imports

3. **Data is preserved:**
   - Existing candles unchanged
   - Bybit data uses DO NOTHING, so no overwrites

---

## Future Enhancements

1. **Per-symbol source override:** Add `preferred_source` column to `asset_metadata` for symbols that work better with one exchange

2. **Source priority configuration:** Make source preference configurable (some users may prefer Bybit as primary)

3. **Data quality scoring:** Track data quality metrics per source to automatically prefer higher-quality source

4. **Multiple fallback sources:** Add CoinGecko or other providers as tertiary fallback

---

## Summary

This hybrid system provides:

- **Maximum data coverage:** 30+ days of 1-minute data
- **Primary source preservation:** Hyperliquid data never overwritten
- **Transparent source tracking:** `data_source` column for debugging
- **Automatic fallback:** No manual intervention needed
- **Clean symbol handling:** Automatic BTC ↔ BTCUSDT mapping
- **Configurable limits:** Adjustable Hyperliquid candle limit
