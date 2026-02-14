# TraeDX → Repo-HL Feature Migration Plan

## Overview

This plan migrates all superior features from traedx to repo-HL, achieving full feature parity. The traedx system is the source of truth for architecture decisions.

---

## Phase 1: Backend Weight Methods & Volatility Services

### 1.1 Add Missing Weight Method Constants

**Location**: `services/index/app/schemas/index.py`

**Task**: Expand valid weight methods from 3 to 5

**Current (repo-HL)**:
- mcap, equal, custom

**Target (traedx)**:
- mcap, equal, custom, inverse_vol, erc

**Dependencies**: None

---

### 1.2 Add Volatility Weight Calculation Schemas

**Location**: `services/index/app/schemas/index.py`

**Task**: Add request/response schemas for volatility-based weight calculation

**Schemas to add**:
- `CalculateWeightsRequest`: symbols, method (inverse_vol/erc), lookback_days, max_weight, min_weight
- `CalculateWeightsResponse`: weights, volatilities, correlations (for ERC), method, data_days, warnings

**Dependencies**: 1.1

---

### 1.3 Create Volatility Calculation Service

**Location**: `services/index/app/services/index/volatility_calculator.py` (new file)

**Task**: Implement volatility-based weight calculation algorithms

**Functions to implement**:
- `calculate_inverse_volatility_weights()`: Weight inversely proportional to annualized volatility
- `calculate_erc_weights()`: Equal Risk Contribution optimization using correlation matrix
- `fetch_historical_returns()`: Get price returns from MarketCandle data
- `calculate_correlation_matrix()`: Compute correlation between assets
- `apply_weight_constraints()`: Enforce min/max weight bounds

**Algorithm notes**:
- Inverse Vol: `weight[i] = (1/vol[i]) / sum(1/vol[j] for all j)`
- ERC: Iterative optimization where `weight[i] * marginal_risk[i] = constant`

**Dependencies**: 1.2, MarketCandle TimescaleDB access

---

### 1.4 Add Volatility Calculation Endpoint

**Location**: `services/index/app/routes/indices.py`

**Task**: Add POST endpoint for calculating volatility-based weights

**Endpoint**: `POST /indices/calculate-weights`

**Behavior**:
- Accept symbols list and method
- Fetch historical candle data for lookback period
- Calculate returns and volatilities
- For ERC: calculate correlation matrix
- Apply weight constraints
- Return weights with metadata and warnings

**Dependencies**: 1.3

---

### 1.5 Integrate Weight Methods into Composition Calculator

**Location**: `services/index/app/services/index/composition_calculator.py`

**Task**: Update composition calculation to support inverse_vol and erc methods

**Changes**:
- Read `weight_method` from Index.composition JSONB
- For inverse_vol/erc: call volatility calculator instead of market cap weights
- Store calculated weights as multipliers for consistency
- Handle insufficient historical data gracefully

**Dependencies**: 1.3

---

### 1.6 Update Index Creation to Support New Methods

**Location**: `services/index/app/routes/indices.py`

**Task**: Allow creating indices with inverse_vol or erc weight methods

**Changes**:
- Validate weight_method accepts new values
- For volatility methods: require sufficient historical data
- Store method in composition JSONB
- Calculate and store initial_weights using volatility service

**Dependencies**: 1.4, 1.5

---

## Phase 2: Sync Handling Alignment

### 2.1 Audit Current Sync Handling Differences

**Task**: Map all sync-related code paths in both systems

**Areas to compare**:
- Error detection for position mismatches
- API response shapes for sync issues
- Frontend error extraction and display
- Sync confirmation flow
- Force close with sync issues

**Output**: List of specific behavioral differences

---

### 2.2 Align Sync Issue Detection

**Location**: `services/index/app/services/trading/open_position.py`

**Task**: Match traedx sync issue detection logic exactly

**Changes**:
- Match sync eligibility status checks
- Match position comparison algorithm
- Match sync issue response structure
- Match error codes and messages

**Dependencies**: 2.1

---

### 2.3 Align Sync API Response Structure

**Location**: `services/index/app/schemas/orders.py`

**Task**: Ensure SyncIssue schema matches traedx exactly

**Fields to verify**:
- symbol, expected_qty, actual_qty, difference
- Any additional metadata fields

**Dependencies**: 2.1

---

### 2.4 Replace SyncConfirmationModal with TraeDX Pattern

**Location**: `services/frontend/src/domains/trading/components/`

**Task**: Align sync UI handling with traedx approach

**Changes**:
- Match modal structure and messaging
- Match user action options (sync, cancel, force)
- Match error display format
- Remove repo-HL specific sync modal if different

**Dependencies**: 2.3

---

### 2.5 Align Sync Error Extraction

**Location**: `services/frontend/src/shared/utils/`

**Task**: Match traedx error extraction utilities

**Functions to align**:
- `isSyncRequiredError()`: Detection logic
- `extractSyncIssues()`: Parsing sync issues from response
- Error message formatting

**Dependencies**: 2.3

---

## Phase 3: Frontend Auth & Balance Handling

### 3.1 Replace useAuth Hook with isAuthenticated Utility

**Location**: `services/frontend/src/domains/trading/components/TradingPanel.tsx`

**Task**: Match traedx auth checking pattern

**Current (repo-HL)**:
```
const { authStatus } = useAuth()
const authenticated = authStatus === 'authenticated'
```

**Target (traedx)**:
```
const authenticated = isAuthenticated()
```

**Dependencies**: Verify isAuthenticated utility exists or port it

---

### 3.2 Align Balance State Management

**Location**: `services/frontend/src/domains/trading/components/TradingPanel.tsx`

**Task**: Match traedx balance handling pattern

**Current (repo-HL)**: Derived from useAccountDashboard query
**Target (traedx)**: Local state with setter

**Changes**:
- Replace query-derived balance with local state
- Add balance update mechanism matching traedx
- Remove useAccountDashboard dependency if not used elsewhere in component

**Dependencies**: 3.1

---

### 3.3 Remove useValidateLimitOrder Hook

**Location**: `services/frontend/src/domains/trading/hooks/`

**Task**: Remove repo-HL specific limit order validation

**Rationale**: traedx does not have this pre-validation step

**Changes**:
- Remove hook file
- Remove hook usage from TradingPanel
- Remove related state (limitOrderValidation, showLimitWarningModal, acknowledgeMarketExecution)
- Match traedx limit order submission flow directly

**Dependencies**: 3.2

---

### 3.4 Add Test Connection Hook

**Location**: `services/frontend/src/domains/trading/hooks/`

**Task**: Port useTestConnection from traedx

**Implementation**:
- Add hook that calls connection test endpoint
- Add usage in TradingPanel matching traedx pattern
- Add any UI elements for connection status

**Dependencies**: Verify backend endpoint exists

---

## Phase 4: Kelly Calculator Integration

### 4.1 Add Kelly Calculator Types

**Location**: `services/frontend/src/domains/trading/components/tools/types.ts` (new file)

**Task**: Port KellyToTradingPanelData type from traedx

**Type definition**:
- amount: number
- takeProfits: array of exit levels
- stopLosses: array of exit levels
- Any additional Kelly-specific fields

**Dependencies**: None

---

### 4.2 Add Kelly Calculator Component

**Location**: `services/frontend/src/domains/trading/components/tools/` (new directory)

**Task**: Port Kelly Calculator component from traedx

**Components to port**:
- KellyCalculator main component
- Any supporting components
- Calculation logic
- UI elements

**Dependencies**: 4.1

---

### 4.3 Add Prefill Props to TradingPanel

**Location**: `services/frontend/src/domains/trading/components/TradingPanel.tsx`

**Task**: Add Kelly Calculator prefill integration

**Props to add**:
- prefillData?: KellyToTradingPanelData | null
- onPrefillConsumed?: () => void

**Behavior**:
- When prefillData provided, populate amount and TP/SL fields
- Call onPrefillConsumed after applying prefill
- Match traedx useEffect logic for prefill handling

**Dependencies**: 4.1, 4.2

---

### 4.4 Integrate Kelly Calculator into Trading Page

**Location**: `services/frontend/src/domains/trading/pages/` or parent component

**Task**: Wire Kelly Calculator to TradingPanel

**Changes**:
- Add Kelly Calculator component to trading page
- Manage prefillData state
- Pass prefill props to TradingPanel
- Match traedx page layout

**Dependencies**: 4.2, 4.3

---

## Phase 5: Prop Naming Alignment

### 5.1 Rename isTestnet to isLiveMode

**Location**: `services/frontend/src/domains/trading/components/TradingPanel.tsx`

**Task**: Match traedx prop naming convention

**Current (repo-HL)**: `isTestnet?: boolean`
**Target (traedx)**: `isLiveMode?: boolean`

**Changes**:
- Rename prop
- Invert boolean logic if needed (isTestnet=true means NOT live)
- Update all usages in parent components
- Update any conditional logic using this prop

**Dependencies**: None

---

## Phase 6: Schema & Type Alignment

### 6.1 Align ExitOrderLevel Type Location

**Location**: `services/frontend/src/domains/trading/`

**Task**: Match traedx type organization

**Current (repo-HL)**: ExitOrderLevel in types.ts
**Target (traedx)**: ExitOrderLevel exported from MultiTPSLEditor

**Changes**:
- Move type to match traedx location
- Update all imports

**Dependencies**: None

---

### 6.2 Align DriftItem Type Location

**Location**: `services/frontend/src/domains/trading/`

**Task**: Match traedx type organization

**Current (repo-HL)**: DriftItem in types.ts
**Target (traedx)**: DriftItem exported from DriftConfirmationModal

**Changes**:
- Move type to match traedx location
- Update all imports

**Dependencies**: None

---

### 6.3 Add ExitOrderInput Type to API

**Location**: `services/frontend/src/domains/trading/api/tradingApi.ts`

**Task**: Ensure ExitOrderInput type matches traedx

**Verify fields**:
- order_type
- level
- market_cap_target
- percentage
- status (if applicable)

**Dependencies**: None

---

## Phase 7: Index Schema Enhancements

### 7.1 Add Coin Tracking Metadata

**Location**: `services/common/traedx_common/infrastructure/database/orm/index.py`

**Task**: Ensure coin composition stores traedx metadata fields

**Fields to verify in coins array**:
- rank_at_add: int (rank when coin was added)
- added_at: datetime string
- removed_at: datetime string or null
- target_weight: float (for custom indices)

**Changes**:
- Add fields if missing
- Update composition JSONB structure
- Update any code that reads/writes coins array

**Dependencies**: None

---

### 7.2 Add Index Helper Methods

**Location**: `services/common/traedx_common/infrastructure/database/orm/index.py`

**Task**: Verify Index model has all traedx helper methods

**Methods to verify**:
- get_weight_method()
- get_initial_weights()
- get_composition_coins()
- get_active_coins()
- add_coin()
- remove_coin()
- get_coin_by_symbol()
- set_selection()
- set_method()
- set_initial_weights()

**Add any missing methods matching traedx implementation**

**Dependencies**: 7.1

---

## Phase 8: Drift Detection Alignment

### 8.1 Extend Drift Detection for Volatility Methods

**Location**: `services/index/app/routes/indices.py`

**Task**: Support drift detection for inverse_vol and erc indices

**Changes**:
- For inverse_vol: recalculate target weights using current volatilities
- For erc: recalculate target weights using current correlations
- Compare current weights against recalculated targets
- Return drift items with recalculation context

**Dependencies**: 1.3

---

### 8.2 Update Rebalance Endpoint for Volatility Methods

**Location**: `services/index/app/routes/indices.py`

**Task**: Support rebalancing for inverse_vol and erc indices

**Changes**:
- Recalculate weights using volatility service
- Update initial_weights in composition JSONB
- Return new weights and calculation metadata
- Include warnings if data quality issues

**Dependencies**: 8.1

---

## Phase 9: Testing & Verification

### 9.1 Unit Tests for Volatility Calculator

**Location**: `services/index/tests/unit/services/`

**Task**: Add comprehensive tests for volatility calculation

**Test cases**:
- Inverse volatility weight calculation
- ERC weight calculation
- Weight constraint enforcement
- Handling of missing/insufficient data
- Edge cases (single asset, equal volatilities)

**Dependencies**: Phase 1 complete

---

### 9.2 Integration Tests for New Endpoints

**Location**: `services/index/tests/integration/`

**Task**: Test new API endpoints

**Test cases**:
- Calculate weights endpoint with various inputs
- Index creation with volatility methods
- Drift detection for volatility indices
- Rebalancing for volatility indices

**Dependencies**: Phase 1, 8 complete

---

### 9.3 Frontend Component Tests

**Location**: `services/frontend/src/domains/trading/__tests__/`

**Task**: Test migrated components

**Test cases**:
- Kelly Calculator functionality
- Prefill flow
- Sync handling
- Auth pattern
- Balance state

**Dependencies**: Phases 3, 4 complete

---

### 9.4 End-to-End Testing

**Task**: Verify complete flows work correctly

**Flows to test**:
- Create inverse_vol index → open position → drift check → rebalance
- Create erc index → open position → drift check → rebalance
- Kelly Calculator → prefill → open position
- Sync issue detection → modal → resolution

**Dependencies**: All phases complete

---

## Phase 10: Cleanup & Documentation

### 10.1 Remove Deprecated Code

**Task**: Delete any repo-HL specific code not in traedx

**Items to remove**:
- useValidateLimitOrder hook (if not in traedx)
- Any repo-HL specific sync handling that differs
- Unused types or components

**Principle**: Zero backward compatibility - delete entirely

---

### 10.2 Verify No Translation Layers

**Task**: Audit for any adapter/shim code

**Check for**:
- Functions converting between formats
- Conditional old vs new paths
- Compatibility code
- Fallback logic

**Action**: Remove any found, refactor properly

---

### 10.3 Update Type Exports

**Task**: Ensure all type exports match traedx organization

**Files to verify**:
- types.ts barrel exports
- Component-colocated types
- API types

---

## Execution Order

1. **Phase 1** (Backend weight methods) - Foundation for new features
2. **Phase 7** (Index schema) - Required for weight method storage
3. **Phase 8** (Drift detection) - Depends on Phase 1
4. **Phase 2** (Sync alignment) - Independent, can parallel with above
5. **Phase 3** (Frontend auth/balance) - Independent
6. **Phase 4** (Kelly Calculator) - Depends on Phase 3
7. **Phase 5** (Prop naming) - Quick alignment
8. **Phase 6** (Type alignment) - Quick alignment
9. **Phase 9** (Testing) - After implementation phases
10. **Phase 10** (Cleanup) - Final step

---

## Risk Assessment

### High Risk
- **Volatility calculation accuracy**: ERC optimization is mathematically complex
- **Historical data availability**: May not have sufficient candle data for lookback periods

### Medium Risk
- **Sync handling differences**: Subtle behavioral differences may exist
- **Balance state change**: Moving from query-derived to local state could introduce staleness

### Low Risk
- **Type reorganization**: Straightforward moves
- **Prop renaming**: Simple find/replace

---

## Success Criteria

1. All 5 weight methods functional (mcap, equal, custom, inverse_vol, erc)
2. Volatility calculation endpoint returns accurate weights
3. Kelly Calculator prefills TradingPanel correctly
4. Sync handling matches traedx behavior exactly
5. Auth and balance patterns match traedx
6. All tests pass
7. No translation layers or backward compatibility code
8. Zero repo-HL specific divergences from traedx
