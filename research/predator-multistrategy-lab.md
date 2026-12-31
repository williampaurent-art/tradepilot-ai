# TradePilot Predator Multi-Strategy Research Lab

Status: isolated research module; not imported by the Worker entry point.

## Purpose
Compare four independent XAUUSD scalping hypotheses without changing production:
- Trend pullback (EMA 9/21/50 alignment and closed-candle reclaim)
- Liquidity sweep and reclaim (20-bar high/low)
- Range breakout (closed candle outside the prior 20-bar range)
- Range reversion (EMA compression and RSI extreme/re-entry)

## Data contract
Pass chronological, contiguous, completed M1 OHLC bars:
`{ time, open, high, low, close, spread? }`.
Timestamps are Unix seconds aligned to M1. Prices must use one consistent basis, preferably Bid. If `spread` is absent, the configured fallback is used and explicitly reported.

## Anti-lookahead rules
- A signal is evaluated using bars through index i only.
- Simulated entry is no earlier than bar i+1 open.
- No current/future candle is used to form a signal.
- If TP and SL are touched in the same OHLC candle, SL is assumed first.
- Only one candidate is counted per candle to reduce correlated duplicate entries.
- The report uses a chronological 60/40 development/holdout split.

## Costs and limitations
Default research assumptions: spread fallback 0.20 price units, 0.05 slippage per side, zero commission unless configured. These are placeholders, not broker-validated values. Prefer real per-bar Bid/Ask spreads, actual commission converted to price units, and measured slippage. OHLC cannot model tick ordering, gaps inside bars, queue position, latency, or liquidity.

## Interpretation
Scores are heuristic evidence indices, not win probabilities. A strategy with fewer than 30 holdout trades is labelled insufficient sample. Even 30 trades are not sufficient for promotion; use rolling walk-forward across years and market regimes, multiple-cost stress tests, then prospective shadow collection. Do not select the best strategy by holdout alone; that creates selection bias.

## Isolation and safety
This module is not imported by `src/index.js`, has no network access, no Telegram integration, no broker connection, no KV/D1 writes and no order execution. It always reports `liveTrading: false`. Production configuration, secrets, bindings and risk settings are untouched.
