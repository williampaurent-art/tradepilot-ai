# TradePilot Volatility-Exhaustion Motif — corrected replay

**Status: weak positive research lead, not a validated trading edge. Shadow only.**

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

Only the volatility-exhaustion motif is retained:
- ATR14 / ATR50 > 1.30
- RSI14 > 30 and <= 45
- close location in the middle 40–60% of the signal candle's range

This is a pattern match, not a probability. It produces BUY or WAIT only. The other previously combined motif (EMA21/EMA50 gap plus candle-range condition) loses on validation and test and has been removed from the candidate module.

## Corrected results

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

The matched BUY baseline, using the same 200-bar warmup, M5 sampling, non-overlap and execution rules:
- Validation: 9,750 trades, TP-first 47.07%, mean -$0.146, PF 0.942.
- Test: 21,700 trades, TP-first 45.87%, mean -$0.367, PF 0.863.

The candidate's untouched test advantage is small: +$0.119/trade and PF 1.049 over only 84 trades. The approximate 95% Wilson interval for the 43/84 TP-first rate is 40.7%–61.6%, which includes 50%.

### Test quarters

| Period | Trades | TP | SL | Mean P&L / trade | PF |
|---|---:|---:|---:|---:|---:|
| 2025 Q4 (partial) | 4 | 3 | 1 | +$2.50 | 3.000 |
| 2026 Q1 | 28 | 16 | 12 | +$0.714 | 1.333 |
| 2026 Q2 | 18 | 5 | 13 | -$2.222 | 0.385 |
| 2026 Q3 | 19 | 9 | 10 | -$0.263 | 0.900 |
| 2026 Q4 | 15 | 10 | 5 | +$1.667 | 2.000 |

Two of the four full 2026 quarters are negative. The quarterly inconsistency and small sample mean the result is not robust enough for live alerts.

## Decision

Keep only this narrow motif as a **shadow research candidate**. No production integration, live Telegram alerts, order execution, merge to production or Cloudflare deployment. It must pass additional frozen rolling walk-forward windows before reconsideration.
