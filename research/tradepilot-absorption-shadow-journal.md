# Prospective XAUUSD absorption shadow journal

**Mode: paper-only. No production Worker wiring, Telegram alert, order execution, or Cloudflare deployment.**

## Purpose

Historical backtests are complete for the current fixed rule. The next valid evidence must come from candles that occur after the rule is frozen. This journal records candidate entries and their subsequent outcomes without placing trades.

## Frozen strategy

The journal delegates signal generation to `buildAbsorptionSimilaritySignal` and does not tune its thresholds. The current detector requires 200 contiguous closed M1 Bid candles, a completed UTC M5 boundary, close time 13:00–20:59 UTC, ATR14/ATR50 > 1.30, RSI14 in (30,45], close location in (0.40,0.60], and 15-minute normalized return > -3 ATR.

Execution assumptions remain fixed:
- BUY entry = next contiguous M1 Bid open + $0.20.
- Exit is measured on Bid.
- TP +$5 and SL -$5 from executable entry.
- Commission, extra slippage and extra latency are zero.
- If TP and SL are touched in the same candle, SL is recorded first.
- Maximum horizon is 240 contiguous M1 bars.
- A quote gap closes an open paper position at the last observed Bid close and labels it GAP, not TP or SL.
- Only one paper position may be open at a time.

## Implementation

- `src/tradepilot-absorption-shadow-journal.js` exports:
  - `createAbsorptionShadowJournal()`
  - `updateAbsorptionShadowJournal({ journal, bars })`
  - `summarizeAbsorptionShadowJournal(journal)`
- `tests/tradepilot-absorption-shadow-journal.test.mjs` covers next-bar entry, fixed spread, idempotent overlapping batches, stop-first collision, gap exit, 240-bar timeout and summary output.
- The caller must persist the returned journal and provide newly closed M1 Bid OHLC bars on each poll. Replaying overlapping batches is safe: bars at or before `lastProcessedBarTs` are ignored.

## Operational limitation

This commit only creates the deterministic paper-journal component and tests. It is not connected to the production Cloudflare Worker or a live feed. The existing public `/gold?timeframe=M1` route returns a recent candle window, but no persistent journal endpoint has been deployed. Therefore this code does not yet collect live shadow observations by itself and cannot be described as running continuously. A separate reviewed integration is required to fetch/validate the candle feed, persist journal state, monitor cron freshness and expose read-only results.

## Promotion criteria

Do not promote based on a handful of observations. Keep parameters frozen and require:
- at least 100 prospective closed trades,
- at least 3 calendar months of observations,
- positive net expectancy and PF > 1 after the stated spread,
- no single month contributing most of total net profit,
- explicit accounting for gap exits, timeouts and missed/stale candles,
- no unresolved feed-quality or journal-integrity errors.

These are minimum research gates, not guarantees of future profitability. No live trading is enabled.
