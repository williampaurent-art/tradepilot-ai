# TradePilot Volatility-Exhaustion Motif — corrected replay and session filter

**Status: weak research lead; not a validated trading edge. Shadow only.**

## Correction to the previous report

The prior combined A-or-B report showing 205 test trades, +$0.297/trade and PF 1.128 was not reproducible from the archived Dukascopy file. A fresh replay of the actual 1,772,348-row archive gives materially different results. The combined rule is negative on the test period and is rejected. The bearish-absorption motif B is also rejected. Do not rely on the earlier combined-rule figures.

## Data, split and execution

- Exact archive: Dukascopy XAUUSD M1, 1,772,348 rows, from 2021-12-28 00:00 UTC to 2026-12-27 23:58 UTC.
- Chronological elapsed-time split: train ends 2024-12-27 14:22:48 UTC; validation ends 2025-12-27 19:10:24 UTC; test runs from that boundary through the final available bar.
- Signals only on a completed M1 candle that closes at a UTC M5 boundary (bar-open timestamp modulo 300 equals 240); entry is the next contiguous M1 open.
- Features are calculated from the latest 200 contiguous M1 bars. Indicator state resets at every missing-minute gap; no synthetic candles.
- BUY entry is next Bid open + $0.20 fixed spread. Exit uses Bid. No commission, additional slippage or latency cost.
- TP +$5 / SL -$5 from executable entry. Same-bar TP and SL collision is scored as SL first.
- Maximum holding period 240 contiguous M1 bars. Gap exits at the last executable Bid close. One position at a time. Trades crossing train/validation boundaries are purged; test timeout outcomes without a complete horizon are excluded.

## Motif retained

- ATR14 / ATR50 > 1.30
- RSI14 > 30 and <= 45
- close location in the middle 40–60% of the signal candle's range

This is a pattern match, not a probability. It produces BUY or WAIT only.

## Base motif results, before session filter

| Measure | Train | Validation | Test |
|---|---:|---:|---:|
| Trades | 245 | 81 | 84 |
| TP first | 109 | 50 | 43 |
| SL first | 99 | 31 | 41 |
| Timeout / gap | 37 | 0 | 0 |
| TP-first rate | 44.49% | 61.73% | 51.19% |
| Mean P&L / trade | +$0.166 | +$1.173 | +$0.119 |
| Profit factor | 1.078 | 1.613 | 1.049 |
| Total P&L | +$40.77 | +$95.00 | +$10.00 |

Matched BUY baseline, same 200-bar warmup, M5 sampling, non-overlap and execution rules:
- Validation: 9,750 trades, TP-first 47.07%, mean -$0.146, PF 0.942.
- Test: 21,700 trades, TP-first 45.87%, mean -$0.367, PF 0.863.

The base candidate's test Wilson 95% interval for TP-first is 40.7%–61.6%, including 50%. Two of four full 2026 quarters are negative.

## Validation-selected UTC session filter

I compared four broad UTC windows on validation and froze the best-performing window, 13:00–20:59 UTC, before evaluating the final test period. This is a validation-selected filter, not an independently proven session effect.

| Period | Trades | TP | SL | TP-first | Mean P&L / trade | PF |
|---|---:|---:|---:|---:|---:|---:|
| Train 13:00–20:59 | 96 | 45 | 42 | 46.88% | +$0.163 | 1.074 |
| Validation 13:00–20:59 | 38 | 25 | 13 | 65.79% | +$1.579 | 1.923 |
| Untouched test 13:00–20:59 | 35 | 21 | 14 | 60.00% | +$1.000 | 1.500 |

Matched baseline restricted to the same UTC window:
- Validation: 4,491 trades, TP-first 46.16%, mean -$0.132, PF 0.947.
- Test: 9,800 trades, TP-first 45.12%, mean -$0.408, PF 0.848.

The session-filtered test sample is only 35 trades. The approximate 95% Wilson interval for 21/35 TP-first is 43.6%–74.4%, including 50%. Test-quarter breakdown: 2026 Q1 11 trades, PF 2.667; Q2 6 trades, PF 0.200; Q3 8 trades, PF 1.000; Q4 9 trades, PF 3.500. Q2 was strongly negative; quarterly samples are tiny.

## Code status and decision

The detector now requires 200 contiguous M1 bars, a completed UTC M5 boundary, the volatility-exhaustion motif, and the 13:00–20:59 UTC validation-selected session. It fails closed to WAIT and remains SHADOW_ONLY.

This is a more selective lead than the base motif, but it is still too small and unstable to call an edge. No production integration, live Telegram alerts, order execution, merge to production or Cloudflare deployment. More frozen rolling out-of-sample windows are required.
