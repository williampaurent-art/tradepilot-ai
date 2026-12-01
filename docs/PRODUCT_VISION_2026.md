# TradePilot AI — Product Vision & Commercial Roadmap

Date: 2026-12-01
Product category: AI Market Intelligence Copilot
Initial market: XAUUSD (gold)
Execution policy: analysis and alerts only; manual trading; no live orders.

## The problem we solve

Retail traders are overloaded with indicators, charts, alerts and conflicting opinions. The costly problem is not a lack of data: it is turning fragmented market information into a coherent, explainable decision while knowing when not to trade.

TradePilot should reduce analysis time and decision inconsistency. It must not promise profits, guaranteed accuracy or automatic prediction of future prices.

## Product promise

**Understand the market. Anticipate conditional scenarios. Decide with context.**

TradePilot is not positioned as another buy/sell signal bot. It is a market-intelligence copilot that explains:
- what the market is doing now;
- which bullish, bearish and neutral scenarios are plausible from current evidence;
- what observable event would activate or invalidate each scenario;
- what data is missing or conflicting;
- how previous forecasts performed on chronological out-of-sample observations.

## Differentiating capabilities

1. **Oracle Predictive Intelligence** — conditional scenarios across M1/M5/M15/H1/H4/D1, with explicit triggers and invalidation.
2. **Liquidity Intelligence** — liquidity pools, sweeps, false breakouts and structure context.
3. **Reversal Radar** — early reversal evidence separated from confirmed structural reversals.
4. **Market Regime Intelligence** — trend, range, transition and volatility state.
5. **TradePilot Memory** — immutable forecast snapshots, matured outcomes, chronological out-of-sample evaluation and comparison with simple baselines.
6. **What Happens Next** — decision-first explanation of the leading conditional scenario, its trigger, invalidation and current blockers.

These engines already exist in the codebase to varying degrees. The roadmap prioritizes making their outputs understandable and proving their value, rather than duplicating engines or inventing unsupported AI claims.

## UX principles

- Lead with a plain-language decision: observe, wait for confirmation, or monitor a conditional scenario.
- Show the main scenario and meaningful alternatives together.
- Explain trigger, invalidation, reference price, data coverage and quote freshness.
- Distinguish relative ranking scores from calibrated probabilities.
- Never hide multi-timeframe conflicts or missing/stale market data.
- Keep advanced evidence available without overwhelming new traders.
- Keep live order execution disabled; all execution remains manual.

## Proposed commercial packages (hypotheses, not active billing)

| Plan | Indicative monthly price | Intended value |
|---|---:|---|
| Starter | €19 | Market overview, basic scenarios and limited Oracle access |
| Professional | €49 | Full Oracle, reversal/liquidity intelligence, alerts and performance journal |
| Institutional | €99 | Advanced scenario history, deeper analytics and expanded research tools |

Prices are positioning hypotheses only. Do not present checkout as available until subscription billing, entitlements, taxes, cancellation, customer support and terms are implemented and tested.

## Validation gates before public launch

### Product usefulness
- Observe at least 15–30 target users using the product.
- Measure time-to-understand, alert usefulness, false-positive reports and weekly retention.
- Confirm that users can explain why a scenario is active, blocked or invalidated.

### Forecast integrity
- Keep immutable forecast snapshots and evaluate only after each horizon matures.
- Report sample size, horizon, class balance, confidence intervals and baseline comparison.
- Require chronological out-of-sample results; do not market small samples as proof.
- Include spread, slippage and commissions before making trade-performance claims.

### Reliability and security
- Verify quote freshness, candle continuity and source provenance.
- Preserve manual-only execution and assert `liveTrading: false`.
- Complete Supabase/JWKS and D1 tenant-isolation tests.
- Verify Cloudflare deployment and migrations before enabling paid access.
- Do not expose private customer data through platform-wide market feeds.

## Delivery sequence

1. **Decision-first cockpit** — explain Oracle's next conditional scenario, alternatives, triggers, invalidations and blockers.
2. **Evidence transparency** — make liquidity, reversal, regime and data-quality explanations readable.
3. **Performance proof** — expose mature out-of-sample metrics and sample sizes without implying guaranteed returns.
4. **Commercial foundation** — plan entitlements, billing and customer lifecycle only after product validation.
5. **Market expansion** — expand beyond XAUUSD only after the gold workflow is reliable and valued.

## Current implementation note

The first cockpit increment adds a decision-first “What Happens Next” panel to the existing Oracle 24-hour market vision. It uses the existing Oracle payload; it does not create new forecasts, alter signal thresholds, change Telegram rules or enable broker execution.
