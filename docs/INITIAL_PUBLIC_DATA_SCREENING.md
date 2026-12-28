# Initial public-data indicator screening (research only)

Date: 2026-12-27

## Data retrieved and checked

### XAUUSD M1
- Source: `getdata-finance/xauusd-1m-ohlcv-metals-historical-data`, file `XAUUSD_1m.csv`.
- Parsed rows: 179,662.
- Period: 2026-03-26 02:28 UTC to 2026-09-25 20:44 UTC.
- Schema: UTC datetime, OHLC, tick volume.
- Audit: no duplicate/out-of-order timestamps; 175 intervals are not exactly one minute apart. Gaps were not forward-filled.
- Limitation: this is a roughly six-month sample, not the requested five-year XAUUSD history. The repository's MIT LICENSE does not unambiguously state separate commercial data rights; treat this as research-only until clarified.

### BTCUSD M1
- Source: `ff137/bitstamp-btcusd-minute-data`, daily update file `data/updates/btcusd_bitstamp_1min_latest.csv`.
- Parsed rows: 1,035,534.
- Period: 2025-01-07 00:01 UTC to 2026-12-27 02:54 UTC.
- Schema: Unix UTC timestamp, OHLC, BTC volume.
- Audit: no duplicate/out-of-order timestamps and no non-one-minute steps in the retrieved file.
- The repository documents the bulk archive separately (2012–2025) and attributes the underlying historical source to the Kaggle Bitcoin Historical Data dataset, CC BY-SA 4.0. This run used the daily updates file only, not the 5-year bulk archive.
- Limitation: roughly two years retrieved, not five years. Spot BTC volume is not equivalent to a CFD broker's executable quote feed.

## First-pass screening protocol

This is a deliberately small diagnostic screen, not the production backtester and not a final candidate ranking:
- 1-minute bars only.
- Chronological 70% development / 30% holdout split; no random shuffle.
- Signal is evaluated at bar close; entry at next bar open.
- Fixed exit at the close of the 11th bar after signal; one position at a time, no overlapping trades.
- Candidates: EMA(9/21) trend pullback, RSI(14) 30/70 re-entry, Donchian(20) close breakout.
- Same holding and cost assumptions for all candidates within each instrument.
- No parameter optimization; no indicator combination tuning.
- Costs are sensitivity assumptions, not measured broker costs: XAUUSD 3 and 5 bps round-trip; BTCUSD 10 and 20 bps round-trip.
- Results are additive trade-return basis points, not a compounded account equity simulation.

## Holdout results

### XAUUSD (3 bps round-trip assumed cost)
| Candidate | Trades | Win rate | Gross expectancy (bps) | Net expectancy (bps) | Profit factor |
|---|---:|---:|---:|---:|---:|
| EMA9/21 pullback | 2,366 | 37.9% | +0.32 | -2.68 | 0.54 |
| RSI14 reversion | 1,016 | 36.2% | -0.97 | -3.97 | 0.43 |
| Donchian20 breakout | 2,460 | 37.9% | +0.11 | -2.89 | 0.52 |

At 5 bps assumed cost, holdout net expectancy was -4.68, -5.97 and -4.89 bps respectively.

### BTCUSD (10 bps round-trip assumed cost)
| Candidate | Trades | Win rate | Gross expectancy (bps) | Net expectancy (bps) | Profit factor |
|---|---:|---:|---:|---:|---:|
| EMA9/21 pullback | 13,123 | 21.5% | +0.22 | -9.78 | 0.27 |
| RSI14 reversion | 6,263 | 22.5% | -0.11 | -10.11 | 0.25 |
| Donchian20 breakout | 14,942 | 20.6% | -0.47 | -10.47 | 0.25 |

At 20 bps assumed cost, holdout net expectancy was -19.78, -20.11 and -20.47 bps respectively.

## Interpretation and next gate

- None of these three simple standalone baselines passes this first screen after the assumed costs.
- EMA9/21 has the least negative holdout expectancy on both instruments in this limited screen, but it is **not** a winner and must not be promoted or integrated on this evidence.
- The very high trade frequency and fixed 10-minute holding horizon make this a diagnostic test only. The exact candidate implementations, multi-timeframe filters, realistic spread/slippage and the shared purged walk-forward engine still need to be tested together.
- The BTC feed is spot exchange data; it cannot validate XAUUSD or broker-specific CFD execution costs.
- The XAUUSD sample is too short to establish regime robustness. A five-year XAUUSD M1 source and a five-year BTCUSD M1 archive must be acquired and validated before the requested full comparison.
- Do not use these results as a profitability claim, production setting, or trade recommendation. No production code, live alerts, or execution behavior was changed.
