# Stage 3 Implementation Report: Lift Sort State to Hook and Add Trade Cycling

## Summary
Lifted sort state from TradesList component to useTradeReplay hook and added Space key to cycle to next trade. This ensures the keyboard shortcut navigates trades in the same order as displayed in the list.

## Files Modified

### 1. `/services/frontend/src/domains/trade-replay/types.ts`
**Changes:**
- Added new sort-related types at the top of the file:
  ```typescript
  export type TradeSortKey = 'exit_timestamp' | 'net_pnl' | 'pnl_percent' | 'capital'
  export type SortDirection = 'asc' | 'desc'
  ```
- Updated `TradesListProps` interface to accept sort props:
  ```typescript
  export interface TradesListProps {
    trades: TradeListItem[]
    loading: boolean
    selectedId: string | null
    onSelect: (portfolioId: string) => void
    sortKey: TradeSortKey
    sortDirection: SortDirection
    onSortChange: (key: TradeSortKey) => void
  }
  ```
- Updated `UseTradeReplayReturn` interface to include sort state and cycling:
  ```typescript
  sortKey: TradeSortKey
  sortDirection: SortDirection
  setSorting: (key: TradeSortKey) => void
  sortedTrades: TradeListItem[]
  selectNextTrade: () => void
  ```

### 2. `/services/frontend/src/domains/trade-replay/hooks/useKeyboardShortcuts.ts`
**Changes:**
- Added optional `onSelectNextTrade` callback to options interface
- Added Space key handler that calls `onSelectNextTrade?.()` when pressed
- Updated dependency array to include `onSelectNextTrade`

### 3. `/services/frontend/src/domains/trade-replay/hooks/useTradeReplay.ts`
**Changes:**
- Added sort state:
  ```typescript
  const [sortKey, setSortKey] = useState<TradeSortKey>('exit_timestamp')
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc')
  ```
- Added `sortedTrades` useMemo that sorts trades by the current sort key/direction
- Added `setSorting` callback that toggles direction or changes sort key
- Added `selectNextTrade` callback that cycles to next trade in sorted order (wraps around)
- Moved `useKeyboardShortcuts` call to after `selectNextTrade` definition
- Changed `enabled` condition from `!!replayData` to `sortedTrades.length > 0` (allows cycling even without a trade selected)
- Added `onSelectNextTrade: selectNextTrade` to keyboard shortcuts options
- Added all new values to return object

### 4. `/services/frontend/src/domains/trade-replay/components/TradesList.tsx`
**Changes:**
- Removed `useState` and `useMemo` imports (no longer needed)
- Removed internal `SortKey` and `SortDirection` type aliases (now imported from types)
- Removed internal sort state (`sortKey`, `sortDirection`, `setSortKey`)
- Removed `sortedTrades` useMemo (trades are now pre-sorted)
- Removed `handleSort` function (replaced by `onSortChange` prop)
- Updated component to accept and use new props: `sortKey`, `sortDirection`, `onSortChange`
- Updated `SortButton` to use `TradeSortKey` type and call `onSortChange` instead of `handleSort`
- Changed list mapping from `sortedTrades.map` to `trades.map` (trades are pre-sorted)

### 5. `/services/frontend/src/domains/trade-replay/TradeReplayPage.tsx`
**Changes:**
- Updated hook destructuring to get new values: `sortKey`, `sortDirection`, `setSorting`, `sortedTrades`
- Removed `trades` from destructuring (using `sortedTrades` instead)
- Changed `hasNoTrades` check to use `sortedTrades.length`
- Changed loading check to use `sortedTrades.length`
- Updated all `trades.length` references to `sortedTrades.length`
- Updated both TradesList usages (desktop and mobile) to pass sort props:
  ```typescript
  <TradesList
    trades={sortedTrades}
    loading={tradesLoading}
    selectedId={selectedTradeId}
    onSelect={selectTrade}
    sortKey={sortKey}
    sortDirection={sortDirection}
    onSortChange={setSorting}
  />
  ```

## Keyboard Shortcuts
The following keyboard shortcuts are now available:
- **Arrow Left/Right**: Step backward/forward through events
- **Home/End**: Jump to start/end of replay
- **Space**: Cycle to next trade in sorted order (wraps around at end)

## Issues Encountered
None. TypeScript compilation passes with no errors.

## Legacy Patterns Removed
- Internal sort state in TradesList component completely removed
- No backward compatibility props or conditional logic added
- Component is now fully controlled - it renders what it receives

## Notes
- The keyboard shortcuts hook now has `enabled: sortedTrades.length > 0` instead of `enabled: !!replayData`. This allows Space to cycle trades even when no trade is selected yet.
- When pressing Space with no trade selected, it selects the first trade in the sorted list.
- When pressing Space on the last trade, it wraps around to the first trade.
