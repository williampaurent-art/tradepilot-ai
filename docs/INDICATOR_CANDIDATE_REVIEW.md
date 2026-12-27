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


## Feed audit update — 2026-12-27 (official quality reports and terms)

### AlgoSpecial: quality is asymmetric by instrument

- XAUUSD M1 quality report: 717,330 rows, 2024-10-21 to 2026-10-30, grade A / 99.9. It reports 438 gaps longer than 2 minutes, 8 flat bars, no duplicate timestamps, no OHLC violations, and no zero-volume or zero-spread rows. This is a promising research candidate, but it is still a third-party broker feed; compare its price path, session offset/DST and spread units against the target execution broker before relying on it.
- BTCUSD M1 quality report: 71,157 rows, 2025-02-22 to 2025-12-25, grade D / 70.0. It reports zero volume and zero spread on every row, 11 gaps longer than 2 minutes, and 19,308 weekend bars flagged by the provider. Do not use this dataset to claim cost-aware BTC scalping performance without an independently sourced spread/cost model and a careful weekend review.
- API documentation is inconsistent: the general overview describes 2,000 rows / 31 days, while the dedicated rate-limits page and focused XAUUSD guide describe 50,000 rows / 366 days. Do not hard-code either limit until an actual API response and headers are checked. Full raw CSV/ZIP/Parquet downloads are advertised as paid; do not assume multi-year full history is free.
- The provider says API use is free for commercial applications but prohibits resale/redistribution as a standalone data service. Preserve attribution and do not redistribute raw bars. The provider also says data is supplied as-is and should be checked against the broker.

### BTC/USD alternatives and licensing boundary

- Bitstamp official OHLC endpoint supports 1-minute candles and up to 1,000 rows per request. Its current API documentation explicitly directs companies using exchange data for commercial purposes to obtain and sign a commercial data licence agreement. It is the strongest exact BTC/USD venue candidate to investigate, but commercial use is not cleared until that agreement is obtained.
- Binance Vision provides downloadable BTCUSDT 1-minute archives, but the current official dataset FAQ limits free archive use to permitted non-commercial/personal research; commercial use requires a separate written enterprise data licence. The terms also prohibit integrating these datasets into commercial trading-bot platforms or distributing signals for compensation. Therefore Binance archives are **not approved for TradePilot's commercial SaaS research pipeline** absent written licensing.
- BTCUSDT is not BTCUSD. Even where a source is legally usable, do not silently relabel USDT quotes as USD or mix it with the target broker feed. Keep symbol, venue, quote currency and timestamps in provenance metadata.

### Decision

1. Keep AlgoSpecial XAUUSD M1 as a provisional, research-only candidate pending a raw-sample audit and target-broker price comparison.
2. Reject the currently audited AlgoSpecial BTCUSD M1 series for execution-cost evaluation in its present form.
3. Investigate Bitstamp BTC/USD licensing and data retrieval before using it for any commercial TradePilot validation. If no licence is available, limit any other public crypto archive to legally permitted non-commercial research and keep it out of the commercial SaaS data pipeline.
4. Do not download paid bundles, pay providers, or add raw market data to this repository. No performance results are claimed; no live signal or production behaviour is changed.

Sources:
- AlgoSpecial XAUUSD M1 quality: https://www.algospecial.com/historical-data/data-quality/xauusd-m1/
- AlgoSpecial BTCUSD M1 quality: https://www.algospecial.com/historical-data/data-quality/btcusd-m1/
- AlgoSpecial API overview and usage: https://www.algospecial.com/data-api/
- Bitstamp official API and commercial data licensing: https://www.bitstamp.net/api/
- Binance official public data repository: https://github.com/binance/binance-public-data
- Binance public dataset FAQ (2026-12-21): https://github.com/binance/binance-public-data/blob/master/FAQ.md


### Kraken BTC/USD historical data candidate — 2026-12-27

Kraken is the strongest newly identified technical candidate for a BTC/USD research feed:
- Kraken publishes downloadable OHLCVT CSV archives for each listed pair, including 1-minute, 5-minute and 15-minute bars, from each market's first trade through 2026-09-30. Rows contain timestamp, OHLC, volume and trade count; timestamps are Unix epoch. Missing intervals are not zero-filled and indicate no trades in the source archive.
- Kraken also publishes downloadable time-and-sales archives with individual public trades (timestamp, price, volume, side/type and trade ID), which could support independent M1 candle reconstruction and execution/microstructure research.
- The public REST OHLC endpoint is not a historical backfill solution: it returns at most 720 completed candles plus the current candle (about 12 hours for M1). Full history requires the downloadable archive or trade history.
- Crucial licensing gate: Kraken's API guidance says prior permission is required for certain non-personal commercial uses of data from publicly accessible endpoints, including market data, and directs applicants to marketdata@kraken.com. The downloadable archive availability does not itself establish a commercial licence.

Decision:
1. Promote Kraken BTC/USD to the **first technical candidate for a licensing inquiry and sample audit**, ahead of the previously rejected AlgoSpecial BTCUSD M1 file.
2. Do not ingest Kraken data into the commercial TradePilot pipeline, publish results based on it commercially, or redistribute it until Kraken confirms the intended use in writing.
3. If written permission is granted, audit the BTC/USD M1 archive for chronology, duplicates, gaps, no-trade intervals, OHLC integrity, volume/trade-count consistency and venue-specific spread/slippage assumptions. Kraken spot BTC/USD is not interchangeable with a CFD broker's BTCUSD quote.
4. Keep any research-only evaluation clearly venue-labelled (Kraken BTC/USD spot) and separate from the target broker execution feed.

Sources:
- https://support.kraken.com/articles/360047124832-downloadable-historical-ohlcvt-open-high-low-close-volume-trades-data
- https://support.kraken.com/articles/360047543791-downloadable-historical-market-data-time-and-sales-
- https://docs.kraken.com/exchange/guides/general/historical-data
- https://docs-legacy.kraken.com/api/docs/guides/global-intro/


### Kraken archive format and gap semantics — verified 2026-12-27
- Kraken's official downloadable OHLCVT archive contains headerless CSV rows in this exact order: `timestamp,open,high,low,close,volume,trades`; Unix timestamps; intervals are 1, 5, 15, 60, 240, 720 and 1440 minutes.
- The archive omits intervals in which no trades occurred. Therefore an absent M1 row is **not automatically a feed outage or a missing vendor record**; it means no trade was recorded for that market interval in Kraken's archive. Do not fabricate a flat candle. Keep these intervals distinct from provider outages and exclude incomplete M5/M15 aggregates when constituent M1 rows are absent.
- Kraken's complete archive is distributed as five approximately 2 GB parts and, at the time of this review, covers market history through 2026-09-30. It is not a lightweight file to fetch from an iPhone or embed in this repository. Quarterly update ZIPs are also published.
- The REST OHLC endpoint is limited to 720 recent candles per interval; it is useful for recent sample validation, not full multi-year backfill.
- Kraken's API guidance requires prior permission for certain non-personal commercial uses of public endpoint data, including market data, via marketdata@kraken.com. Treat the planned TradePilot SaaS use as **not cleared** until written approval; the downloadable archive's availability does not itself grant commercial rights.
- The importer now reports `noTradeMinutes` alongside the legacy `missingMinutes` counter, so downstream research can distinguish absent trade intervals from confirmed provider outages.
Sources:
- https://support.kraken.com/articles/360047124832-downloadable-historical-ohlcvt-open-high-low-close-volume-trades-data
- https://docs-legacy.kraken.com/api/docs/guides/global-intro/


### AlgoSpecial XAUUSD M1 — live API sample audit (2026-12-27)
A one-day public API sample was fetched from the documented `/api/ohlc.php` endpoint, using the provider's `XAUUSDM` request alias (response canonical symbol: `XAUUSD`), timeframe M1, date 2026-10-30. No paid file was used and no raw provider data was committed.

Observed response:
- 1,258 M1 rows, from broker-server timestamp `2026.10.30 00:00:00` through `20:57:00`.
- 0 duplicate timestamps, 0 missing minute intervals in the returned sequence, 0 invalid OHLC rows, 0 zero-volume rows.
- TickVolume ranged from 64 to 1,199.
- Spread was exactly 240 points on all 1,258 rows (one unique value). This is a material warning: the field exists but does not show variation in this sample, so it must not be assumed to represent realistic variable execution spread. It is not converted into money because the broker point/contract mapping is not verified.
- Prices ranged from low 3869.928 to high 4018.809 during the returned sample. This range is descriptive only and is not treated as an execution-feed validation.

Cross-timeframe consistency:
- The provider's same-day M5 endpoint returned 252 bars; M15 returned 84 bars.
- Rebuilt M5 from M1 using complete five-minute buckets: 251 full buckets matched the provider's M5 bars exactly on Open, High, Low, Close and summed TickVolume (1,255 field comparisons, zero mismatches).
- Rebuilt M15 from M1 using complete fifteen-minute buckets: 83 full buckets matched the provider's M15 bars exactly on Open, High, Low, Close and summed TickVolume (415 field comparisons, zero mismatches).
- One final partial M1 bucket remained in each timeframe at the end of the sample; it was excluded from exact aggregation comparison. It must not be used as a completed candle in backtests.

Important limitations:
- This is an internal consistency check across three timeframes from the same provider, not an independent feed comparison and not evidence that the prices match the target CFD broker.
- AlgoSpecial labels timestamps as broker-server time. The broker UTC offset for this dataset has not been independently established, so this sample is not yet eligible for session-of-day research or UTC-based walk-forward slicing.
- The API overview states a 2,000-row/31-day preview ceiling, while specialized pages advertise 50,000 rows/366 days. This one-day request returned 1,258 rows and stayed below the stricter ceiling; continue to use 2,000/31 days conservatively.
- Constant spread makes cost-aware M1 scalping conclusions unreliable until independently calibrated against the target broker's live/historical spread.
- No strategy backtest, signal hit-rate, net expectancy or profitability conclusion was produced from this sample.

Source pages:
- https://www.algospecial.com/data-api/xauusd/
- https://www.algospecial.com/data-api/
- https://www.algospecial.com/data-api/rate-limits/


## Combination research stage — 2026-12-27

Five additional comparison sets are now generated without changing production:
- EMA9/21 + RSI14 entries filtered by ADX >= configurable threshold and DI direction.
- ATR Channel Flip entries filtered by the same ADX/DI rule.
- Bollinger/Keltner Squeeze Release entries filtered by the same ADX/DI rule.
- FVG first retest requiring a same-direction confirmed liquidity sweep in the preceding configurable 1–5 bars.
- Confirmed liquidity sweep requiring a same-direction BOS/CHoCH event in the preceding configurable 1–5 bars.

Equal Highs/Lows are attached as contextual metadata only; they do not add a directional vote. All combination sets are compared alongside the three standalone baselines using the same candle array, spread, slippage, commission, stop-first same-bar policy and holding horizon.

Important limitations:
- The confluence candidates currently operate on one timeframe only. They are not yet the intended M15 context / M5 confirmation / M1 trigger pipeline.
- The CI dataset is deterministic synthetic OHLC. Its purpose is causality, indexing, and regression testing, not market-performance measurement.
- A zero-signal candidate is not a failed test; it may be too restrictive. A small trade count cannot support a reliable ranking.
- Do not select a champion from synthetic results or tune thresholds on the eventual untouched test window.

Current status: combination builders and deterministic tests are committed on the research branch. No real historical profitability backtest has been run. The AlgoSpecial XAUUSD feed remains provisional until broker-time offset and spread units are validated; the currently audited BTCUSD feed remains unsuitable for cost-aware scalping.


## Purged walk-forward comparison implementation — 2026-12-27

compareSignalSetsWalkForward now evaluates precomputed causal candidate sets in chronological test windows:
- Requires explicit spread, slippage and commission fields; omitted costs are rejected even if the general backtester has zero defaults.
- Uses a historical warm-up prefix before the first test fold.
- Restricts signal-generation events to each fold's test window.
- Keeps an additional maxHoldBars of price data after each signal window so late trades are not forcibly liquidated at the fold boundary.
- Purges that exit horizon before the next test window, preventing positions from crossing folds.
- Discards an incomplete final fold and reports each fold separately; it does not automatically optimize parameters or declare a winner.

The new deterministic tests validate fold boundaries, cost consistency and the zero-cost guard. These are protocol/regression tests on synthetic candles, not a market backtest.


### AlgoSpecial documentation conflict resolution — 2026-12-27

A fresh review of the provider's currently published pages confirms that the public limits are internally inconsistent:
- The general API overview says the free preview is limited to 2,000 rows and 31 days, and says complete CSV/ZIP/Parquet downloads are paid.
- The focused XAUUSD guide and dedicated rate-limit page say 50,000 rows and 366 days.
- The provider's XAUUSD guide uses the canonical request symbol `XAUUSD`; a prior one-day audit used the legacy `XAUUSDM` alias and the response identified the canonical symbol as `XAUUSD`.

Research policy: continue to cap automated requests at the stricter 2,000 rows / 31 days until the live endpoint response, response metadata and rate-limit headers are directly observed for the exact symbol/timeframe. Do not rely on the larger limit merely because a specialized page advertises it. Do not infer the server UTC offset from the timestamp format or from a single date. The previously audited 2026-10-30 sample had a constant spread field (240 points), so spread remains unsuitable as a variable historical execution-cost series until independently calibrated.

No paid dataset is to be purchased. No raw data is to be committed. The source remains provisional and research-only; its own terms allow commercial-app research use but prohibit standalone raw-data resale/redistribution and require independent broker verification.

Sources reviewed 2026-12-27:
- https://www.algospecial.com/data-api/
- https://www.algospecial.com/data-api/xauusd/
- https://www.algospecial.com/data-api/rate-limits/
- https://www.algospecial.com/data-api/csv-json/


## Candidate engine audit — 2026-12-27

A code-path audit found that the earlier standalone candidate builders recalculated ATR/EMA/RSI from the full historical prefix at every bar. This made longer M1 samples impractical. The research branch now precomputes Wilder ATR(14), EMA(9/20/21) and RSI(14) series once, then evaluates the standalone baselines in a linear pass (with bounded 20-bar Bollinger windows). The EMA9/21 + RSI crossback also now enforces EMA9 above EMA21 for BUY and below EMA21 for SELL; the prior EMA21 calculation was not being used in the directional condition.

A 20,000-bar regression test was added to guard the long-history standalone path. This is a runtime/logic test, not a profitability test. Structure/liquidity modules still have bounded pivot scans and need separate profiling before claiming the entire combined candidate suite scales to the full 717k-bar provider history.
