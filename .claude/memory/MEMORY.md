# TraeDX Project Memory

## Platform Overview
- Crypto index trading platform (10 backend microservices, 12 frontend domains)
- Exchanges: Bybit + Hyperliquid
- Auth: SIWE (Sign-In With Ethereum)
- Charts: KLineChart
- Notifications: Pushover

## SaaS Tier Structure (Decided Feb 2025)
- **Explorer** ($0) - Free, no live trading, explore only, 2 indices, 5 coins, 3 positions
- **Trader** ($49/mo, $39/mo annual) - Live trading, all order types, 5 indices, 10 coins, 15 positions, basic analytics
- **Analyst** ($99/mo, $79/mo annual) - Full analytics, trade replay, unlimited everything, priority support
- **Testnet removed entirely** for launch (premium feel)
- **Rebates**: Volume-based (0.020% base → 0.018% at $5M → 0.015% at $25M → 0.012% at $100M)
- **Payments**: Crypto-native first (USDC via connected wallet), no Stripe for initial launch
- Old tiers (Free/$29.99 Essential/$49.99 Pro) replaced entirely

## Key Files
- Pricing page: `services/frontend/src/domains/pricing/PricingPage.tsx`
- CTA section (landing): `services/frontend/src/domains/landing/components/CTASection.tsx`
- Performance placeholders: `services/frontend/src/domains/performance/PerformancePage.tsx`
- Full report: `.claude/temp/saas-tier-pricing-report.md`

## No Subscription Infrastructure Exists Yet
- No backend tier enforcement
- No payment processing
- No feature gate middleware
- Migration 010 removed old unused subscription tables
