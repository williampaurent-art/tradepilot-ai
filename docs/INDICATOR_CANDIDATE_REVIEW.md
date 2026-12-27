# External indicator candidate review — 2026-12-27

This is a technical triage, not a profitability ranking. None of the candidates below has yet passed an XAUUSD/BTCUSD M1/M5 out-of-sample test with broker-specific spread and slippage.

## Shortlist

| Candidate | Intended role | Evidence / known limits | Decision |
|---|---|---|---|
| Liquidity Sweep Detector (MQL5 CodeBase #81213) | Entry-context event: wick beyond a confirmed swing or previous-day level, then close back inside | Closed-bar signal; ATR-normalized wick and close-back filters; swing strength 3; buffers for bullish/bearish sweep. Published examples include XAUUSD M5/M15, but no independently verified expectancy or BTC test. | Highest-priority external reference for the sweep module. Reimplement rules only after source review and compare against our independent detector. |
| Liquidity Sweep Equal Highs/Lows (MQL5 CodeBase #79401) | Liquidity-pool context around equal highs/lows | Open-source; equal-level tolerance based on ATR; swing confirmation introduces delay; author explicitly warns a sweep alone does not predict direction. | Second priority; use as level-quality/context, not standalone BUY/SELL. |
| ATR Channel Flip (MQL5 CodeBase #81547) | Trend-regime filter | EMA(20) with ATR(14) channel, flip only after close outside channel; author reports code-concordance check on 4,000 EURUSD H1 bars, not profitability and not XAU/BTC scalping. | Candidate M15/H1 regime filter only; likely too delayed as M1 trigger. |
| ADR Exhaustion Scanner Multi Symbol (MQL5 CodeBase #81553) | Late-breakout / remaining-range risk filter | Compares current daily range with ADR(14) from closed days; author explicitly says used range is information, not a reversal signal. Broker server-day and symbol suffix matter. | Candidate risk/context filter, never a reversal signal. |

## Integration rules

1. Keep all signals on completed candles. A forming candle may be displayed as provisional context but cannot vote.
2. Keep sweep, FVG, trend regime and ADR exhaustion as separate evidence fields; do not count correlated features as independent votes.
3. Require the exact instrument feed and broker symbol mapping. BTCUSD and XAUUSD price scales, sessions and spread regimes differ.
4. Evaluate M1 trigger with M5 confirmation and M15/H1 context. Do not optimize all timeframes on the same sample.
5. Use chronological train / validation / untouched test partitions and walk-forward windows. Include spread, slippage, commissions, missed fills and conservative same-bar stop-first handling.
6. Compare the challenger against the existing champion and simple baselines. Promote only on statistically credible improvement in net expectancy and drawdown, not win rate alone.
7. No external compiled EX4/EX5 binary is accepted as auditable source. Prefer source code with a license that permits the intended commercial use.

## Source pages

- Liquidity Sweep Detector: https://www.mql5.com/en/code/81213
- Liquidity Sweep Equal Highs/Lows: https://www.mql5.com/en/code/79401
- ATR Channel Flip: https://www.mql5.com/fr/code/81547
- ADR Exhaustion Scanner Multi Symbol: https://www.mql5.com/en/code/81553

## Current state

The in-repo challenger implements an independent rolling-range sweep and first-retest FVG detector in shadow mode. It is not a verbatim port of these external indicators. It cannot change production signals or execute orders. Synthetic CI tests verify code behavior only; no real-market performance claim is made.
