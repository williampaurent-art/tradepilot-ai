# Absorption candidate — fixed-rule rolling-window audit

**Decision: remain shadow-only. This is a robustness diagnostic, not a production approval.**

## Why this audit exists

The session + 15-minute pressure rule had only 18 untouched 2026 test trades. This audit applies the already-frozen rule across calendar quarters and half-years without changing its thresholds. It is not a parameter search.

## Fixed rule and execution assumptions

- XAUUSD Dukascopy M1 Bid OHLC archive: 1,772,348 rows, 2021-12-28 through 2026-12-27 UTC; missing minutes are not synthesized.
- Requires 200 contiguous M1 bars; all indicator warmups reset at quote gaps.
- Signal only after a completed M1 candle at a UTC M5 boundary.
- Candle close-time session: 13:00–20:59 UTC.
- ATR14 / ATR50 > 1.30; RSI14 in (30,45]; close location in (0.40,0.60]; 15-minute close-to-close return / ATR14 > -3.0.
- BUY only. Entry at next contiguous M1 Bid open + fixed $0.20; exit at Bid. Spread applied once; commission, extra slippage and extra latency are zero.
- TP +$5, SL -$5; stop wins if both touched in one bar; one position at a time; max 240 contiguous M1 bars; gap exit at last executable Bid close.
- No parameter fitting or threshold changes in this audit.

## Fixed-rule results by calendar quarter

| Period | Trades | TP | SL | Timeout | Gap | TP-first | Mean P&L | PF | Net |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 2021 Q4 (partial) | 1 | 0 | 1 | 0 | 0 | 0% | -$5.00 | 0.00 | -$5.00 |
| 2022 Q1 | 5 | 1 | 4 | 0 | 0 | 20.0% | -$3.00 | 0.25 | -$15.00 |
| 2022 Q2 | 1 | 1 | 0 | 0 | 0 | 100% | +$5.00 | n/a | +$5.00 |
| 2022 Q3 | 1 | 0 | 0 | 0 | 1 | n/a | +$1.33 | n/a | +$1.33 |
| 2022 Q4 | 5 | 4 | 0 | 0 | 1 | 100% | +$3.93 | 56.02 | +$19.64 |
| 2023 Q1 | 6 | 5 | 1 | 0 | 0 | 83.3% | +$3.33 | 5.00 | +$20.00 |
| 2023 Q2 | 3 | 1 | 2 | 0 | 0 | 33.3% | -$1.67 | 0.50 | -$5.00 |
| 2023 Q3 | 4 | 1 | 2 | 1 | 0 | 33.3% | -$1.54 | 0.45 | -$6.17 |
| 2023 Q4 | 8 | 2 | 5 | 0 | 1 | 28.6% | -$1.94 | 0.39 | -$15.48 |
| 2024 Q1 | 5 | 3 | 2 | 0 | 0 | 60.0% | +$1.00 | 1.50 | +$5.00 |
| 2024 Q2 | 7 | 3 | 4 | 0 | 0 | 42.9% | -$0.71 | 0.75 | -$5.00 |
| 2024 Q3 | 10 | 6 | 3 | 0 | 1 | 66.7% | +$1.45 | 1.94 | +$14.52 |
| 2024 Q4 | 4 | 2 | 2 | 0 | 0 | 50.0% | $0.00 | 1.00 | $0.00 |
| 2025 Q1 | 10 | 8 | 2 | 0 | 0 | 80.0% | +$3.00 | 4.00 | +$30.00 |
| 2025 Q2 | 2 | 0 | 2 | 0 | 0 | 0% | -$5.00 | 0.00 | -$10.00 |
| 2025 Q3 | 2 | 1 | 1 | 0 | 0 | 50.0% | $0.00 | 1.00 | $0.00 |
| 2025 Q4 | 9 | 7 | 2 | 0 | 0 | 77.8% | +$2.78 | 3.50 | +$25.00 |
| 2026 Q1 | 5 | 3 | 2 | 0 | 0 | 60.0% | +$1.00 | 1.50 | +$5.00 |
| 2026 Q2 | 1 | 0 | 1 | 0 | 0 | 0% | -$5.00 | 0.00 | -$5.00 |
| 2026 Q3 | 5 | 4 | 1 | 0 | 0 | 80.0% | +$3.00 | 4.00 | +$15.00 |
| 2026 Q4 through Dec 27 | 7 | 5 | 2 | 0 | 0 | 71.4% | +$2.14 | 2.50 | +$15.00 |

Quarterly counts are tiny. PF values from one or two trades are not meaningful estimates of a durable edge.

## Rolling half-year diagnostics

| Window | Trades | TP | SL | Mean P&L | PF | Net |
|---|---:|---:|---:|---:|---:|---:|
| 2025 H2 (validation-selected era) | 11 | 8 | 3 | +$2.27 | 2.67 | +$25 |
| 2026 H1 (untouched test) | 6 | 3 | 3 | $0.00 | 1.00 | $0 |
| 2026 H2 through Dec 27 (untouched test) | 12 | 9 | 3 | +$2.50 | 3.00 | +$30 |

The 2026 H1/H2 contrast is a warning: the strategy did not show a positive aggregate in H1, then performed well in H2. The sample remains too small to infer a stable regime edge.

## Untouched test uncertainty

The previously defined 2026 test remains 18 trades: 12 TP, 6 SL; TP-first 66.67%; mean +$1.667/trade; PF 2.00; net +$30. The approximate 95% Wilson interval for 12/18 is 43.7%–83.7%. The one-sided exact binomial p-value against a 50% TP-first null is 0.119. This does not establish a true TP-first rate above 50%.

## Reconciliation note

An independent full-archive implementation of the frozen rule reproduces the validation (23 trades, 16 TP / 7 SL) and untouched test (18 trades, 12 TP / 6 SL) results, but finds 60 train trades rather than the earlier report's 59, including one partial-2021 trade and one additional 2023 training-period trade compared with the earlier annual summary. The earlier annual count table is therefore not treated as reconciled. This discrepancy does not change the validation/test counts or the rejection decision; the training and annual summaries should be reconciled before being used as canonical metrics.

## Decision

Do not merge into the production engine, enable Telegram alerts, or deploy this candidate. The fixed rule has inconsistent quarter/half-year performance and only 18 untouched test trades. More data and a larger, prospectively frozen paper/shadow sample are required. No claim of profitability is made.

## Full-archive descriptive result and drawdown

Across the full archive, this independent replay generated 101 trades: 57 TP, 39 SL, 1 time exit and 4 quote-gap exits; net +$88.85 price units, mean +$0.88/trade, PF 1.45. This is a mixed-period descriptive total that includes the validation period used to choose the filters; it is not a clean out-of-sample performance estimate.

The chronological trade-equity diagnostic shows a maximum peak-to-trough drawdown of approximately -$41.65 and a longest losing streak of five trades. These are price-unit results under the specified fixed $5 barrier model, not account-currency returns or a position-sizing simulation. The positive full-archive net must not obscure the 2023 losses, weak quarters, and small sample sizes.
