# Event Navigation Island Implementation Report

## Summary
Replaced the trade replay right sidebar EventTimeline and bottom PlaybackControls bar with a new floating EventNavigationIsland component. The page now uses a 2-column layout (trades list + chart with floating island) instead of the previous 3-column layout.

## Files Created

### `/services/frontend/src/domains/trade-replay/components/EventNavigationIsland.tsx`
- New floating island component positioned at bottom-center of chart
- Shows current event with full details in center
- Prev/next peek cards on sides with gradient fade overlays
- Navigation arrows between peek cards and center
- Step counter at bottom ("3 / 12")
- Slide animation when navigating between events
- Extracted `getEventDetails()` function from EventTimeline's EventDetails component
- All formatting utilities (toNumber, formatCurrency, formatPercent, formatMarketCap, formatTime, formatDate, formatDuration) migrated from EventTimeline

### `/services/frontend/src/domains/trade-replay/components/TWAPBadge.tsx`
- Small floating badge for TWAP progress summary
- Positioned at top-right of chart area
- Shows "TWAP: X/Y" slices count
- Color-coded by status (completed=green, failed=red, paused=yellow, in_progress=blue)

## Files Modified

### `/services/frontend/src/domains/trade-replay/TradeReplayPage.tsx`
- Changed desktop layout from 3-column (`lg:grid-cols-[280px_1fr_320px]`) to 2-column (`lg:grid-cols-[280px_1fr]`)
- Removed all EventTimeline usages
- Removed all PlaybackControls usages
- Added EventNavigationIsland inside chart container with relative positioning
- Added TWAPBadge overlay on chart
- Mobile layout: removed "Timeline" tab, now only "Chart" and "Trades" tabs
- Mobile chart view also includes the EventNavigationIsland
- Removed unused hook values from destructuring: `isPlaying`, `togglePlayback`, `playbackSpeed`, `setPlaybackSpeed`, `stepForward`, `stepBackward`, `jumpToStart`, `jumpToEnd`
- Note: These hooks still exist in useTradeReplay and work with keyboard shortcuts

### `/services/frontend/src/domains/trade-replay/components/index.ts`
- Removed exports: `EventTimeline`, `PlaybackControls`
- Added exports: `EventNavigationIsland`, `TWAPBadge`

### `/services/frontend/src/domains/trade-replay/types.ts`
- Removed `PlaybackControlsProps` interface
- Replaced `EventTimelineProps` with `EventNavigationIslandProps` interface:
  ```typescript
  export interface EventNavigationIslandProps {
    events: ReplayEvent[]
    currentStep: number
    onNavigate: (step: number) => void
  }
  ```

## Files Deleted

### `/services/frontend/src/domains/trade-replay/components/EventTimeline.tsx`
- Completely removed (576 lines)
- All functionality migrated to EventNavigationIsland

### `/services/frontend/src/domains/trade-replay/components/PlaybackControls.tsx`
- Completely removed (179 lines)
- Play/pause functionality still available via keyboard shortcuts (Space key)
- Step forward/backward available via arrow keys
- Jump to start/end available via Home/End keys

## Key Implementation Decisions

1. **Keyboard shortcuts remain the primary control** - The useKeyboardShortcuts hook is still active, so users can use:
   - Space: play/pause
   - Left/Right arrows: step backward/forward
   - Home/End: jump to start/end

2. **Animation approach** - Used simple CSS transform translation (4px shift) for subtle slide effect when navigating. The `slideDirection` state triggers the animation and auto-resets after 300ms.

3. **Peek card design** - Peek cards show truncated event title and time only, with gradient fade overlay on the inner edge pointing toward center. The gradient uses `from-surface/95 to-transparent` to blend with the island background.

4. **Details grid layout** - EventDetailsGrid uses responsive grid (`grid-cols-2 sm:grid-cols-3`) to fit more details on wider screens.

5. **TWAP Progress kept above chart** - The full TWAPProgress component is still shown above the chart container for detailed TWAP information. The TWAPBadge is just a quick reference overlay.

## Issues Encountered

None.

## Legacy Patterns Outside Scope

1. `PLAYBACK_SPEEDS` constant in types.ts is no longer used by any UI component but kept for potential future use and because it's a simple constant array.

2. `PlaybackState` interface in types.ts is no longer used directly but kept for potential future use.

3. The `UseTradeReplayReturn` interface still includes all playback-related return values even though they're not destructured in TradeReplayPage. This is intentional as the hook still provides them for the keyboard shortcuts functionality.
