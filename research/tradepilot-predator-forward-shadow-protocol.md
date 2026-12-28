# Predator forward shadow protocol

## Purpose
Measure the frozen XAUUSD volatility-exhaustion candidate on candles that arrive after this protocol is adopted. This is a research logger, not a live trading signal, not connected to the production engine, and not an order executor.

## Frozen rule set
- Candidate: BUY-only volatility-exhaustion motif.
- Signal is emitted only after a completed UTC M5 boundary and within 13:00–20:59 UTC.
- The current classifier additionally requires ATR14/ATR50 > 1.30, RSI14 in (30, 45], close location in (0.40, 0.60], and 15-minute normalized return > -3 ATR.
- Source: BiQuote M1 OHLC is Mid and is stamped with candle open time in UTC. Convert each OHLC price to synthetic Bid by subtracting $0.10 (half of the fixed $0.20 spread). Exclude `backfilled: true` bars because BiQuote documents that their price basis can differ from ordinary Mid candles.
- Entry: next contiguous M1 synthetic Bid open + fixed $0.20 spread (synthetic Ask).
- Exit: synthetic Bid OHLC; TP +$5 and SL -$5 from executable entry.
- If TP and SL are both touched in one M1 candle, count SL first.
- Maximum horizon: 240 contiguous M1 candles. Quote interruptions are recorded as GAP at the last executable Bid close.
- Commission, additional slippage, and additional latency cost are zero by the user's stated research assumption. Spread is applied once.

## Recording requirements
1. Keep each initial observation immutable and identify it by instrument, strategy version, and signal candle timestamp.
2. Store the signal timestamp, entry timestamp, executable entry, spread assumption, TP/SL prices, and frozen strategy version.
3. Never create an observation from an unfinished M1/M5 candle or a non-contiguous next entry candle.
4. Deduplicate by deterministic observation ID. A duplicate with different contents is a conflict, not an update.
5. Resolve only with subsequently observed Bid candles in timestamp order. Do not silently bridge quote gaps.
6. Keep OPEN observations open until TP, SL, GAP, or the full timeout horizon is observed.
7. Do not change thresholds, session, labels, or execution assumptions during the forward sample. Any candidate revision gets a new strategy version and a separate track.
8. Report every observation, including losses, gaps, and still-open trades. Do not report only wins.

## Evaluation gate
Do not promote based on a handful of trades. Require at least 100 fully resolved forward observations and at least 3 calendar months, then evaluate TP-first rate, expectancy, profit factor, drawdown, loss streaks, and stability by month. Use uncertainty intervals and compare against a same-session baseline. A positive point estimate alone is insufficient. Continue paper/shadow mode until the evidence is robust; no production deployment is authorized by this PR.

## Implementation
- `src/tradepilot-predator-shadow.js`: pure observation creation, resolution, and append/deduplication helpers.
- `tests/tradepilot-predator-shadow.test.mjs`: closed-boundary, contiguous-entry, executable-price, collision, gap, incomplete-horizon, and deduplication tests.
- The Worker minute Cron fetches the existing BiQuote OHLC endpoint and persists the shadow journal in the existing TP_STATE KV namespace. Journal writes occur only when an observation is created or resolved; unchanged status snapshots are coalesced.
- The journal is isolated from the production signal decision, Telegram alerts, and order execution. It does not submit trades.
