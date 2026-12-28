# TradePilot Absorption Similarity — first walk-forward candidate

**Status: promising research candidate; shadow only, not production-approved.**

## What was discovered

A search over recurring XAUUSD M1 market states found two BUY-side motifs that both describe a possible exhaustion/absorption state:

1. **Volatility exhaustion:** ATR14 / ATR50 > 1.30, RSI14 in (30, 45], and the candle closes in the middle 40–60% of its range.
2. **Bearish absorption reversal:** (EMA21 − EMA50) / ATR14 in (−1.00, −0.30], close location in (0.40, 0.60], and candle range / ATR14 in (1.00, 1.50].

The combined rule emits a BUY candidate if either motif matches. These are empirical state matches, not probabilities. No SELL rule is supported by this experiment.

## Data and execution

- Dukascopy XAUUSD M1 Bid archive: 1,772,348 bars, 2021-12-28 through 2026-12-27 UTC.
- Signals evaluated only after a completed M1 candle at a UTC five-minute boundary; the next contiguous M1 open is the entry.
- All rolling indicators reset at quote gaps; no synthetic missing candles.
- BUY entry = next Bid open + fixed $0.20 spread; exit on Bid.
- TP +$5 / SL −$5 from executable entry. If both barriers occur in the same M1 candle, SL is assumed first.
- Maximum holding period: 240 contiguous M1 bars. Timeout or quote gap exits at the last executable Bid close.
- One position at a time; subsequent signals are ignored until the prior position has exited.
- No commission, additional slippage, or latency cost. The fixed $0.20 spread is applied once.

## Discovery and selection

- Features: EMA21/50 gap normalized by ATR14, ATR14/ATR50, RSI14, close location, candle range/ATR14, plus short returns and volume ratio for the wider mining screen.
- Searched 63 feature combinations and 567 recurring directional signatures using training support and validation support thresholds.
- The two motifs above were selected using the validation period only. Their thresholds were frozen before the final test period.
- Chronological split: training through 2024-12-24; validation 2024-12-24 to 2025-12-25; untouched test 2025-12-25 to 2026-12-27. Labels crossing split boundaries were purged by the 240-minute maximum horizon.

## Results

| Measure | Validation | Untouched test |
|---|---:|---:|
| Trades | 172 | 205 |
| TP first | 104 | 107 |
| SL first | 60 | 95 |
| Timeout / gap | 8 | 3 |
| TP-first rate | 60.47% | 52.20% |
| Mean realized P&L / trade | +$1.242 | +$0.297 |
| Profit factor | 1.690 | 1.128 |

The event-driven BUY baseline over the same periods was negative:
- Validation: 11,973 trades, 47.47% TP first, mean −$0.124, PF 0.951.
- Test: 27,155 trades, 46.29% TP first, mean −$0.333, PF 0.875.

### Test-period stability

| Test quarter | Trades | TP | SL | Mean P&L / trade | PF |
|---|---:|---:|---:|---:|---:|
| 2025 Q4 (partial) | 5 | 3 | 2 | +$1.000 | 1.500 |
| 2026 Q1 | 62 | 35 | 27 | +$0.645 | 1.296 |
| 2026 Q2 | 55 | 26 | 28 | −$0.194 | 0.924 |
| 2026 Q3 | 39 | 20 | 18 | +$0.293 | 1.127 |
| 2026 Q4 | 44 | 23 | 20 | +$0.346 | 1.152 |

The 95% Wilson interval for the test TP-first rate is approximately 45.4%–58.9%; it includes 50%. One of four full test quarters is negative. The positive aggregate is therefore not statistically decisive and not yet stable enough to claim a durable edge.

## Decision

Keep this as a **shadow research candidate**. Do not send live trading alerts, connect it to execution, merge it into the production engine, or deploy it. It is the first similarity pattern in this screen that has remained net positive on the untouched year, but its edge is modest, the test sample is limited, and quarterly performance is mixed.

Next validation must be a pre-registered rolling walk-forward on additional unseen data, with thresholds frozen and no selection based on the next test window. Reject it if the positive expectancy does not persist.
