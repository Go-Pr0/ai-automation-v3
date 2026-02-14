# TraeDX SaaS Tier & Pricing Strategy Report

## Executive Summary

TraeDX is a fully-featured crypto index trading platform with 10 backend microservices, 100+ API endpoints, 4 order types, 5 composition methods, advanced analytics, trade replay, and real-time charting. Currently **zero monetization infrastructure** exists - all features are open to all users with no payment system, no tier enforcement, and no rebate program.

This report proposes a **3-tier SaaS model** (Free / Trader / Analyst) combined with an **industry-leading low-rebate strategy** (0.02%) to attract high-volume traders, creating a dual revenue engine: subscriptions + volume-based rebates.

---

## Part 1: Complete Feature Inventory

### Core Trading (Available to All Authenticated Users)
| Feature | Description |
|---------|-------------|
| Market Orders | Immediate execution at current prices |
| Limit Orders | Triggered when index market cap reaches target |
| TWAP Orders | Time-Weighted Average Price execution over configurable duration |
| Scaled Entry (DCA) | Multiple entry levels with weighted average entry |
| Long & Short | Both directions supported |
| Leverage 1x-100x | Full leverage range |
| Take Profit / Stop Loss | Multiple TP/SL levels per position |
| Partial Close | Close percentage of position |
| Position Modification | Increase/decrease size |

### Index Builder
| Feature | Description |
|---------|-------------|
| Coin Selection | Top 200 coins by market cap |
| Market Cap Weighting | Default proportional weighting |
| Equal Weighting | Equal allocation per coin |
| Inverse Volatility | 45-day lookback, lower vol = higher weight |
| Risk Parity (ERC) | Equal Risk Contribution method |
| Custom Weighting | Manual weight input |
| Live Composition Preview | Real-time weight visualization |

### Dashboard
| Feature | Description |
|---------|-------------|
| Portfolio Overview | Total value, unrealized P&L, return % |
| Account Health Widget | Visual health indicator |
| Equity Sparkline | Quick equity curve |
| 7-Day Quick Stats | Trades, win rate, net P&L, avg return |
| Activity Feed | Recent events timeline |
| Sync Status Alerts | Position drift detection with fix actions |
| Pending Orders Table | All pending limit/TWAP/scaled orders |
| Open Positions Table | Expandable with individual coin positions |
| Trade History | Recent closed trades |

### Performance Analytics
| Feature | Status | Description |
|---------|--------|-------------|
| Overview Tab | Active | Top stats, performance grid, equity curve, monthly calendar, trade list |
| Analytics Tab | Active | Detailed trade analysis, risk metrics, performance breakdowns |
| Calendar Tab | Active | Calendar heatmap, daily/monthly P&L visualization |
| Reports Tab | Placeholder | Weekly/monthly summaries, tax reports, shareable cards |
| Risk Tab | Placeholder | Max drawdown, Sortino ratio, risk-reward, SL/TP usage analysis |
| Journal Tab | Placeholder | Trade notes, pattern tagging, emotional state tracking |
| Leaderboard Tab | Placeholder | Verified leaderboard, compare with other traders |

### Trade Replay
| Feature | Description |
|---------|-------------|
| Trade Selection | Sidebar with sorting (exit time, P&L, duration) |
| KLineChart Replay | Candle-by-candle playback with event markers |
| Speed Control | 0.5x, 1x, 2x, 4x playback |
| Timeframe Selection | 1m, 5m, 15m, 30m, 1h, 4h |
| Stats Panel | Entry/exit details, P&L, duration, fees, event timeline |
| Equity Curve | Per-trade equity visualization |
| Replay Modes | Full view (all candles) or progressive reveal |

### Settings & Infrastructure
| Feature | Description |
|---------|-------------|
| SIWE Authentication | Sign-In With Ethereum wallet auth |
| Agent Wallets | Per-network automated trading wallets (testnet/mainnet) |
| Circuit Breaker | Manual trading halt with metrics dashboard |
| Pushover Notifications | Stop loss, take profit, limit orders, sync events |
| Auto-Rebalancing | Automatic rebalance on market cap flips |
| Testnet/Mainnet Toggle | Paper trading vs real funds |
| Index Sharing | Public shareable index URLs with duplication |

### Admin (Internal Only)
- User management, portfolio oversight, system health, background tasks, audit logs

---

## Part 2: Competitor Pricing Analysis

### Chart & Analytics Platforms

| Platform | Free | Tier 1 | Tier 2 | Tier 3 | Tier 4 |
|----------|------|--------|--------|--------|--------|
| **TradingView** | $0 (limited) | Essential $14.95/mo | Plus $29.95/mo | Premium $59.95/mo | Ultimate (higher) |
| **Nansen** | $0 (basic) | Pioneer $99/mo | Professional $999/mo | - | - |
| **TokenMetrics** | - | Starter $19/mo | Advanced (mid) | Professional (high) | - |

### Trading Bot / Execution Platforms

| Platform | Free | Tier 1 | Tier 2 | Tier 3 |
|----------|------|--------|--------|--------|
| **3Commas** | $0 (1 bot) | ~$29/mo | ~$49/mo | Expert $59/mo |
| **Altrady** | Paper only | $28/mo | ~$55/mo | $90/mo |
| **Shrimpy/Bitsgap** | Limited | ~$29/mo | ~$59/mo | ~$119/mo |

### Key Observations
- **$29-59/mo** is the sweet spot for serious retail traders
- **$99+/mo** targets professional/institutional (Nansen model)
- Most platforms use **3 tiers** (Free + 2 paid)
- Analytics platforms charge **significantly more** than trading tools
- **Annual billing** typically saves 15-25%

### Exchange Fee Landscape

| Exchange | Maker Fee (VIP 0) | Taker Fee (VIP 0) | Best VIP Maker | Best VIP Taker |
|----------|-------------------|--------------------|--------------------|---------------------|
| **Bybit Derivatives** | 0.020% | 0.055% | 0.000% (Supreme) | 0.030% (Supreme) |
| **Bybit Spot** | 0.100% | 0.100% | 0.030% (Supreme) | 0.045% (Supreme) |
| **Hyperliquid** | 0.010% | 0.035% | -0.002% (VIP 4+) | 0.015% (VIP 6) |

### Exchange Affiliate/Builder Programs

| Program | Revenue Share | Notes |
|---------|--------------|-------|
| **Bybit Affiliate** | 30-50% of referral fees | Daily payouts, no cap, tiered by performance |
| **Hyperliquid Builder** | 100% of builder fee | Builder sets own fee per order, requires 100 USDC |
| **Hyperliquid Referral** | 10% of referral fees | First $1B volume, 4% discount to referred user |
| **Hyperliquid Staking Referral** | Up to 40% of fees | Based on HYPE staking tier, can share 50% back |

---

## Part 3: Pricing Strategy Recommendation

### The Dual Revenue Model

**Revenue Stream 1: SaaS Subscriptions**
- Predictable monthly recurring revenue
- Scales with user count, not volume
- Justifies premium analytics investment

**Revenue Stream 2: Trading Fee Rebates**
- Your cut from exchange affiliate/builder programs
- Scales with user trading volume
- High-value traders generate significant ongoing revenue

### Rebate Strategy: 0.02% User Rate

Your proposal of **0.02% effective fee** for users is aggressive and strategic:

| Scenario | Standard Exchange Rate | TraeDX User Rate | Your Rebate from Exchange |
|----------|----------------------|-------------------|---------------------------|
| **Bybit Derivatives** | 0.055% taker | 0.02% passed to user | ~0.035% kept (via affiliate) |
| **Hyperliquid** | 0.035% taker | 0.02% builder fee | 0.02% collected (builder code) |

**Why this works:**
- Bybit base taker fee is 0.055%. With a 50% affiliate share, you earn ~0.0275%. You rebate users down to 0.02% effective, keeping the difference + your affiliate commission
- Hyperliquid builder codes let you set ANY fee on top. You set 0.02% builder fee, users pay exchange fee + your 0.02%, but their total is still far below standard rates
- **For a trader doing $1M/month volume**: 0.02% = $200/month to you in builder fees alone

### Volume Economics (Per User)

| Monthly Volume | Fee at 0.06% (standard) | Fee at 0.02% (TraeDX) | User Saves | Your Revenue |
|---------------|-------------------------|------------------------|------------|--------------|
| $100K | $60 | $20 | $40/mo | ~$20/mo |
| $500K | $300 | $100 | $200/mo | ~$100/mo |
| $1M | $600 | $200 | $400/mo | ~$200/mo |
| $5M | $3,000 | $1,000 | $2,000/mo | ~$1,000/mo |
| $10M | $6,000 | $2,000 | $4,000/mo | ~$2,000/mo |

A single whale doing $10M/month generates $2,000/month in rebate revenue - more than 40 Pro subscribers.

---

## Part 4: Tier Structure Recommendation

### Option A: 3-Tier Model (RECOMMENDED)

After analyzing your feature set, competitor landscape, and target market, I recommend **3 tiers with trading-focused branding**:

---

### FREE - "Explorer"
**Price: $0/month**
**Target: New users evaluating the platform, paper traders**

| Category | Limit |
|----------|-------|
| Active Indices | 2 |
| Coins per Index | 5 |
| Concurrent Positions | 3 |
| Order Types | Market only |
| Composition Methods | Market Cap, Equal Weight |
| Trade History | 7 days |
| Network | Testnet only |

**Features Included:**
- Dashboard (basic stats only - no equity sparkline, no 7-day stats)
- Trading page (market orders, basic chart)
- Basic chart with limited timeframes (1h, 4h, 1d)
- Index builder (2 indices, basic methods)
- Real-time rebalancing

**Features Excluded:**
- All performance analytics
- Trade replay
- Agent wallet automation
- Notifications (Pushover)
- Mainnet/live trading
- Limit/TWAP/Scaled orders
- Advanced composition methods
- Custom weighting

**Rebate: N/A (testnet only)**

**Rationale:** The free tier lets users experience the platform's core index trading concept on testnet. It's a genuine sandbox that demonstrates value without giving away the analytical edge. Testnet-only removes risk and reduces support burden.

---

### TIER 1 - "Trader"
**Price: $49/month ($39/mo annual = $468/year, save 20%)**
**Target: Active retail traders who want execution tools and basic analytics**

| Category | Limit |
|----------|-------|
| Active Indices | 5 |
| Coins per Index | 10 |
| Concurrent Positions | 15 |
| Order Types | All (Market, Limit, TWAP, Scaled Entry) |
| Composition Methods | All 5 methods |
| Trade History | 90 days |
| Network | Testnet + Mainnet |

**Features Included (everything in Free plus):**
- Full dashboard (equity sparkline, 7-day stats, activity feed, sync alerts)
- Live trading (mainnet)
- All order types (limit, TWAP, scaled entry)
- All composition methods (inverse vol, risk parity, custom)
- Agent wallet automation
- Pushover notifications
- Full chart with all timeframes
- Performance Overview tab (stats, equity curve, trade list)
- Performance Calendar tab (heatmap)
- Kelly calculator
- Auto-rebalancing
- Index sharing
- Circuit breaker controls

**Features Excluded:**
- Performance Analytics tab (detailed breakdowns)
- Trade Replay
- Reports (when built)
- Risk Dashboard (when built)
- Trading Journal (when built)
- Leaderboard (when built)
- Priority support

**Rebate: 0.02% per trade**

**Rationale:** This is the "get serious" tier. It unlocks live trading with all order types - the core value proposition. Basic performance overview is included because traders need to see if they're profitable. But the deep analytical tools that help traders *improve* are reserved for the next tier, creating a natural upgrade path.

---

### TIER 2 - "Analyst"
**Price: $99/month ($79/mo annual = $948/year, save 20%)**
**Target: Professional/serious traders who want deep analytics to optimize performance**

| Category | Limit |
|----------|-------|
| Active Indices | Unlimited |
| Coins per Index | Unlimited (up to 200) |
| Concurrent Positions | Unlimited |
| Order Types | All |
| Composition Methods | All |
| Trade History | Unlimited |
| Network | Testnet + Mainnet |

**Features Included (everything in Trader plus):**
- Performance Analytics tab (detailed trade analysis, risk metrics, breakdowns)
- Trade Replay (full candle-by-candle replay with stats)
- Reports generation (when built)
- Risk Dashboard (when built)
- Trading Journal (when built)
- Leaderboard access (when built)
- Unlimited indices and positions
- Unlimited trade history
- Priority support (faster response times)
- Drift analytics

**Rebate: 0.02% per trade (same as Trader)**

**Rationale:** The Analyst tier targets traders who understand that improving their process is how they grow profits. Trade replay alone is worth the upgrade - being able to review trades candle-by-candle is invaluable for pattern recognition. The unlimited limits remove all friction for power users who might be running 20+ index strategies simultaneously.

---

### Why NOT 2 Paid Tiers?

Your current pricing page has Essential ($29.99) and Pro ($49.99). Here's why I recommend changing:

1. **$29.99 is too cheap for live trading access.** You're offering a platform that lets people trade real money with advanced order types. Serious traders will pay $49 without blinking. At $29.99, you're leaving money on the table AND attracting less serious users who increase support burden.

2. **$49.99 for everything is also too cheap.** Trade replay + full analytics + unlimited everything for $49.99? Nansen charges $99/mo for analytics alone. Your analytics are trading-specific and actionable - they're worth premium pricing.

3. **The $49 → $99 gap creates a clear value ladder.** Trader tier = execution focus. Analyst tier = optimization focus. This is a genuine difference in user needs, not artificial gating.

4. **$99/mo for the top tier positions you as premium.** This signals "professional tool" not "toy for beginners." Your target users (high-volume traders) won't blink at $99/mo - they spend more on a single bad trade.

---

### Why These Specific Names?

**"Explorer" (Free):** Suggests discovery, exploration - trying things out. Non-committal, inviting.

**"Trader" (Tier 1):** Direct, no-nonsense. This is for people who trade. It's what they identify as.

**"Analyst" (Tier 2):** Aspirational upgrade. Implies going beyond trading into understanding *why* - the analytical edge. Traders who want to become better analysts of their own performance.

**Alternatives considered:**
- "Basic/Pro/Elite" - too generic, no personality
- "Starter/Growth/Scale" - SaaS-speak, doesn't resonate with traders
- "Paper/Live/Pro" - "Paper" has negative connotation
- "Free/Essential/Pro" - (current) "Essential" is forgettable

---

## Part 5: Feature Gating Matrix

| Feature | Explorer (Free) | Trader ($49/mo) | Analyst ($99/mo) |
|---------|:-:|:-:|:-:|
| **TRADING** | | | |
| Market Orders | Testnet only | Full | Full |
| Limit Orders | - | Full | Full |
| TWAP Orders | - | Full | Full |
| Scaled Entry | - | Full | Full |
| Long & Short | Testnet only | Full | Full |
| Leverage 1-100x | Testnet only | Full | Full |
| Multi TP/SL | - | Full | Full |
| Agent Wallet | - | Full | Full |
| Circuit Breaker | - | Full | Full |
| **INDEX BUILDER** | | | |
| Active Indices | 2 | 5 | Unlimited |
| Coins per Index | 5 | 10 | Unlimited |
| Market Cap Weight | Yes | Yes | Yes |
| Equal Weight | Yes | Yes | Yes |
| Inverse Volatility | - | Yes | Yes |
| Risk Parity | - | Yes | Yes |
| Custom Weight | - | Yes | Yes |
| Index Sharing | - | Yes | Yes |
| **POSITIONS** | | | |
| Concurrent Positions | 3 | 15 | Unlimited |
| Position Modification | Testnet only | Full | Full |
| Auto-Rebalancing | - | Yes | Yes |
| **DASHBOARD** | | | |
| Portfolio Overview | Basic | Full | Full |
| Equity Sparkline | - | Yes | Yes |
| 7-Day Quick Stats | - | Yes | Yes |
| Activity Feed | - | Yes | Yes |
| Sync Alerts | - | Yes | Yes |
| **PERFORMANCE** | | | |
| Overview Tab | - | Yes | Yes |
| Analytics Tab | - | - | Yes |
| Calendar Tab | - | Yes | Yes |
| Reports Tab | - | - | Yes (when built) |
| Risk Dashboard | - | - | Yes (when built) |
| Trading Journal | - | - | Yes (when built) |
| Leaderboard | - | - | Yes (when built) |
| Trade History | 7 days | 90 days | Unlimited |
| **TRADE REPLAY** | | | |
| Full Replay | - | - | Yes |
| Candle-by-candle | - | - | Yes |
| Speed Controls | - | - | Yes |
| Event Timeline | - | - | Yes |
| **CHARTS** | | | |
| KLineChart | Basic | Full | Full |
| All Timeframes | 1h, 4h, 1d | All | All |
| Drawing Tools | Limited | Full | Full |
| Indicators | 2 max | All | All |
| **NOTIFICATIONS** | | | |
| Pushover | - | Yes | Yes |
| In-App | Basic | Full | Full |
| **SUPPORT** | | | |
| Community | Yes | Yes | Yes |
| Email | - | Yes | Yes |
| Priority | - | - | Yes |
| **NETWORK** | | | |
| Testnet | Yes | Yes | Yes |
| Mainnet | - | Yes | Yes |
| **REBATE** | | | |
| Trading Fee Rate | N/A | 0.02% | 0.02% |

---

## Part 6: Revenue Projections

### Subscription Revenue (Year 1 Targets)

| Scenario | Free Users | Trader ($49) | Analyst ($99) | Monthly MRR | Annual ARR |
|----------|-----------|--------------|---------------|-------------|------------|
| Conservative | 500 | 50 | 15 | $3,935 | $47,220 |
| Moderate | 2,000 | 200 | 60 | $15,740 | $188,880 |
| Optimistic | 5,000 | 500 | 150 | $39,350 | $472,200 |

### Rebate Revenue (Year 1 Targets)

Assuming Trader and Analyst users trade live:

| Scenario | Active Traders | Avg Monthly Volume | 0.02% Revenue/User | Monthly | Annual |
|----------|---------------|-------------------|---------------------|---------|--------|
| Conservative | 50 | $200K | $40 | $2,000 | $24,000 |
| Moderate | 200 | $500K | $100 | $20,000 | $240,000 |
| Optimistic | 500 | $1M | $200 | $100,000 | $1,200,000 |

### Combined Revenue

| Scenario | Subscriptions | Rebates | Total Annual |
|----------|--------------|---------|--------------|
| Conservative | $47K | $24K | $71K |
| Moderate | $189K | $240K | $429K |
| Optimistic | $472K | $1.2M | $1.67M |

**Key insight:** At moderate scale, rebate revenue overtakes subscription revenue. This validates the strategy of keeping rebates low (0.02%) to attract volume - the real money is in the volume, not the subscription.

---

## Part 7: Pricing Page Comparison with Current

### Current (What's in the code now)
| | Free | Essential | Pro |
|---|---|---|---|
| Price | $0 | $29.99/mo | $49.99/mo |
| Indices | 2 | 5 | 10 |
| Coins/Index | 5 | 8 | 10 |
| Positions | 3 | 10 | 25 |
| History | 7 days | 90 days | 365 days |

### Proposed (This recommendation)
| | Explorer | Trader | Analyst |
|---|---|---|---|
| Price | $0 | $49/mo | $99/mo |
| Indices | 2 | 5 | Unlimited |
| Coins/Index | 5 | 10 | Unlimited |
| Positions | 3 | 15 | Unlimited |
| History | 7 days | 90 days | Unlimited |
| Key Gate | Testnet only | Live trading + execution | Full analytics + replay |

### Price Increase Justification
- **Trader ($29.99 → $49):** Live trading access with all order types. 3Commas Expert is $59. Altrady top tier is $90. $49 is competitive for a platform that handles real money.
- **Analyst ($49.99 → $99):** Full analytics + trade replay + unlimited. Nansen Pioneer is $99. For a tool that directly helps traders make more money, $99 is easily justified.
- **Annual discount (20%):** Trader = $39/mo, Analyst = $79/mo. Competitive with current Essential/Pro pricing but delivering more value.

---

## Part 8: Implementation Priorities

### Phase 1: Backend Subscription Infrastructure
1. User tier model (add to UserSettings or separate table)
2. Stripe integration for payments
3. Feature gate middleware (check tier on protected endpoints)
4. Usage tracking (index count, position count)

### Phase 2: Frontend Tier Enforcement
1. Update pricing page with new tiers/pricing
2. Feature gate hook (`useFeatureAccess`)
3. Upgrade prompts at gate points
4. Billing/subscription page in settings

### Phase 3: Rebate System
1. Builder fee configuration (Hyperliquid builder codes)
2. Affiliate tracking (Bybit referral program)
3. Fee breakdown display in UI
4. Rebate savings dashboard ("You've saved $X vs standard rates")

### Phase 4: Premium Feature Buildout
1. Reports tab implementation
2. Risk Dashboard implementation
3. Trading Journal implementation
4. Leaderboard implementation

---

## Part 9: Open Questions for User Decision

1. **Annual pricing discount:** 20% recommended. Should it be more aggressive (25-30%) to encourage annual commits?

2. **Trial period:** 14 days on Trader tier? Should Analyst also have a trial?

3. **Rebate tiering:** Should Analyst users get a better rebate (e.g., 0.015%) as an additional incentive?

4. **Free tier mainnet:** Should free users be able to trade small amounts on mainnet, or strictly testnet only? Testnet-only reduces support burden but may hurt conversion.

5. **Grandfathering:** What happens to current users when tiers launch? Grace period? Auto-assign to Trader tier temporarily?

6. **Payment provider:** Stripe is standard, but do you want crypto payments (USDC/USDT) as well given the audience?

7. **Volume-based tier upgrades:** Should users who trade above certain volumes get automatic tier upgrades or discounts?

---

## Sources

### Competitor Pricing
- [TradingView Pricing](https://www.tradingview.com/pricing/)
- [TradingView Plans Compared](https://www.mindmathmoney.com/articles/tradingview-plans-compared-free-vs-essential-vs-plus-vs-premium-vs-ultimate-2025-guide)
- [3Commas Pricing](https://3commas.io/pricing)
- [Altrady Pricing](https://www.altrady.com/pricing)
- [Nansen Plans](https://www.nansen.ai/plans)
- [TokenMetrics Pricing](https://www.tokenmetrics.com/token-metrics-pricing)

### Exchange Fees & Programs
- [Bybit Fee Structure](https://www.bybit.com/en/help-center/article/Trading-Fee-Structure/)
- [Bybit VIP Program](https://www.bybit.com/en/help-center/article/Benefits-of-the-VIP-Program)
- [Bybit Affiliate FAQ](https://www.bybit.com/en/help-center/article/Bybit-Affiliate-Program-General-FAQ)
- [Hyperliquid Fees](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/fees)
- [Hyperliquid Builder Codes](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/builder-codes)
- [Hyperliquid Referrals](https://hyperliquid.gitbook.io/hyperliquid-docs/referrals)
- [Hyperliquid Staking Referral Proposal](https://hyperliquid.gitbook.io/hyperliquid-docs/referrals/proposal-staking-referral-program)
