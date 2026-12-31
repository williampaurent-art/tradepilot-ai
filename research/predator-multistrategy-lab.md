# TradePilot Predator Multi-Strategy Research Lab

Status: isolated research module; not imported by the Worker entry point.

## Purpose
Compare four independent XAUUSD scalping hypotheses without changing production:
- Trend pullback (EMA 9/21/50 alignment and closed-candle reclaim)
- Liquidity sweep and reclaim (20-bar high/low)
- Range breakout (closed candle outside the prior 20-bar range)
- Range reversion (EMA compression and RSI extreme/re-entry)

## Data contract
Pass chronological, completed M1 bars using either legacy Bid OHLC plus optional spread:
`{ time, open, high, low, close, spread? }`
or explicit Bid/Ask OHLC:
`{ time, open, high, low, close, askOpen, askHigh, askLow, askClose }`.
The `normalizeDukascopyRows` adapter converts historical rows `{ts,o,h,l,c,ao,ah,al,ac,v}` into the explicit schema. Timestamps are Unix seconds aligned to M1. Ask OHLC is used for short-side executable prices and Bid OHLC for long-side exits. If Ask OHLC is absent, the simulator uses the supplied per-bar spread or configured fallback.

## Anti-lookahead rules
- A signal is evaluated using bars through index i only.
- Simulated entry is no earlier than bar i+1 open.
- No current/future candle is used to form a signal.
- If TP and SL are touched in the same OHLC candle, SL is assumed first.
- Only one candidate is counted per candle to reduce correlated duplicate entries.
- Only one simulated position may be active at a time within each continuous market segment; eligible signals during an active position are suppressed.
- Market closures split the history into separate continuous segments. No candles are synthesized, and indicators/trades never cross a timestamp gap. Segments shorter than 80 bars are excluded from the walk-forward run.
- The report uses a chronological 60/40 development/holdout split. Trades opened in development but not closed before the boundary are excluded from development metrics and counted separately, preventing holdout prices from leaking into development outcomes.

## Costs and limitations
Default research assumptions: spread fallback 0.20 price units, 0.05 slippage per side, zero commission unless configured. These are placeholders, not broker-validated values. Prefer full broker Bid/Ask OHLC, actual commission converted to price units, and measured slippage. Dukascopy history is not the user's broker feed. OHLC cannot model tick ordering inside a bar, queue position, latency, or liquidity.

## Interpretation
Scores are heuristic evidence indices, not win probabilities. A strategy with fewer than 30 holdout trades is labelled insufficient sample. Even 30 trades are not sufficient for promotion; use rolling walk-forward across years and market regimes, multiple-cost stress tests, then prospective shadow collection. Do not select the best strategy by holdout alone; that creates selection bias.

## Isolation and safety
This module is not imported by `src/index.js`, has no network access, no Telegram integration, no broker connection, no KV/D1 writes and no order execution. It always reports `liveTrading: false`. Production configuration, secrets, bindings and risk settings are untouched.


## Preliminary five-year historical screening (2026-12-31)

Dataset: Dukascopy XAUUSD M1 Bid/Ask, 2021-12-28 through 2026-12-27; 1,772,348 rows. There are 1,342 continuous segments with at least 80 bars; 1,765,594 bars are included and 6,754 short-fragment bars excluded. No missing candles are synthesized. The chronological 60/40 boundary by row index is 2024-12-24 18:12 UTC. One trade crossing the boundary is excluded from development metrics.

**Important reproducibility qualification:** these figures came from an independent Python reproduction of the current JavaScript module's indicator, candidate, fill, position-suppression, and split rules, run against the downloaded archive. The GitHub Actions historical runner was added but did not produce a verified run, so these figures are not represented as a direct Node execution of the module. Re-run the same report under Node/CI before treating the numbers as final.

### Baseline costs
Actual Bid/Ask OHLC; $0.05 slippage per side; zero commission; ATR stop 1.0; target 1.5R; maximum hold 60 M1 bars; minimum heuristic score 65.

| Strategy | Development trades / PF / expectancy | Holdout trades / PF / expectancy | Holdout win rate |
|---|---:|---:|---:|
| Trend pullback | 301,165 / 0.196 / -$0.3889 | 140,366 / 0.491 / -$0.6939 | 19.22% |
| Liquidity sweep | 17,307 / 0.233 / -$0.4008 | 10,141 / 0.541 / -$0.6503 | 21.63% |
| Breakout | 33,824 / 0.189 / -$0.3987 | 16,779 / 0.478 / -$0.6814 | 19.31% |
| Range reversion | 2 / 0.000 / -$2.5488 | 1 / 0.000 / -$5.9111 | 0%; insufficient sample |

### Higher-cost stress
$0.10 slippage per side and $0.02 commission per side.

| Strategy | Holdout trades / PF / expectancy | Holdout win rate |
|---|---:|---:|
| Trend pullback | 145,080 / 0.428 / -$0.8223 | 17.83% |
| Liquidity sweep | 10,336 / 0.475 / -$0.7874 | 20.21% |
| Breakout | 17,450 / 0.414 / -$0.8098 | 17.82% |
| Range reversion | 1 / 0.000 / -$6.0011 | 0%; insufficient sample |

The baseline reproduction generated 519,754 eligible simulated entries and suppressed 1,216,548 overlapping eligible signals. This is a severe overtrading warning. None of the three sufficiently sampled strategies has positive holdout expectancy or profit factor above 1. Range reversion has no meaningful evidence.

**Decision:** do not promote or connect any strategy to production. The 60/40 holdout has now been inspected and must be treated as consumed; it must not be used repeatedly to tune parameters. Next research should diagnose the excessive trigger frequency using development data only, add spread/volatility and higher-timeframe context filters, and then use rolling walk-forward folds plus a fresh untouched forward period. These figures are exploratory, not proof of broker-executable performance or profitability.
