# Stage 5 Implementation Report: Auto-Select First Trade on Page Load

## Summary

Added auto-selection of the first trade when the trade replay page loads, so users immediately see trade data instead of an empty state.

## File Modified

`/Users/lampe/Documents/development/projects/repo-HL/services/frontend/src/domains/trade-replay/hooks/useTradeReplay.ts`

## Change Made

Added a useEffect hook (lines 88-93) that auto-selects the first trade when trades load:

```typescript
// Auto-select first trade when trades load
useEffect(() => {
  if (sortedTrades.length > 0 && !selectedTradeId) {
    setSelectedTradeId(sortedTrades[0].portfolio_id)
  }
}, [sortedTrades, selectedTradeId])
```

## Placement

- After: `sortedTrades` useMemo (line 86)
- Before: `setSorting` callback (line 95)

This placement ensures:
1. `sortedTrades` is available for the effect
2. Effect runs before any callbacks that depend on selection state

## Design Decisions

1. **Uses `setSelectedTradeId` directly** instead of `selectTrade` callback
   - `selectTrade` calls `reset()` which resets currentStep to 0
   - On initial load, currentStep is already 0, so reset is unnecessary
   - Avoids adding `selectTrade` to dependencies

2. **Condition: `sortedTrades.length > 0 && !selectedTradeId`**
   - Only auto-selects if trades exist AND no trade is currently selected
   - Respects user's manual selection (won't override)
   - Handles empty trades list gracefully

3. **Dependencies: `[sortedTrades, selectedTradeId]`**
   - `setSelectedTradeId` is stable (from useState), not needed in deps
   - Effect re-runs when trades change or selection changes

## Edge Cases Handled

| Case | Behavior |
|------|----------|
| Empty trades list | Condition fails, nothing selected |
| Trade already selected | Condition fails, no change |
| Trades load after mount | Effect runs, selects first |
| User selects different trade | Won't override (selectedTradeId truthy) |
| Sorting changes | sortedTrades changes, but selectedTradeId is still set, so no re-select |

## Issues

None. This is an additive change with no backward compatibility concerns.

## Files Deleted

None.

## Legacy Patterns

None introduced. No translation layers or fallback logic.
