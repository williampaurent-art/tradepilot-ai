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


## Historical feed candidate — AlgoSpecial API (2026-12-27)

Potential zero-cost source for a first *research-only* sample:
- XAUUSD guide advertises M1 through MN1, a 1.8M-row gold catalog, free anonymous API, and states commercial-app use is allowed provided the data is not resold or redistributed as a standalone data service.
- Crypto guide advertises M1 through MN1 and BTC symbols; exact symbol and history must be checked in the catalog before selecting BTCUSD versus BTCUSDT.
- API docs report broker-server timestamps, so session features must not assume UTC until the offset/DST behavior is independently established.
- The published XAUUSD M15 quality report (2017-01-19 to 2026-10-30, 225,077 rows, grade A 97/100) reports 2,942 gaps, 1,364 zero/missing-spread rows, 19 flat bars and 6 weekend bars. This is a structural report for M15 only; it does not certify M1 data.
- The general API overview and focused instrument pages show conflicting anonymous preview limits (2,000 rows/31 days versus up to 50,000 rows/366 days). Confirm actual endpoint limits before building an importer around them.

Decision: best candidate to investigate for a no-cost initial dataset, but **not yet accepted**. First retrieve the exact XAUUSD M1 and BTCUSD/BTCUSDT M1 quality reports, inspect raw timestamps and coverage, verify that spread is usable or explicitly model conservative broker costs, and compare the XAUUSD series with the target broker. Do not treat this feed as broker-equivalent or use the M15 grade as proof of M1 quality. Do not place raw provider data in this repository.

Sources:
- https://www.algospecial.com/data-api/
- https://www.algospecial.com/data-api/xauusd/
- https://www.algospecial.com/data-api/crypto/
- https://www.algospecial.com/historical-data/data-quality/xauusd-m15/
