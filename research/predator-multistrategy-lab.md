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
