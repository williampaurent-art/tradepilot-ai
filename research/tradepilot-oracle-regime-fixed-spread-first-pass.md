# ORACLE regime-gating first pass — fixed $0.20 spread

**Decision: reject for production; retain as a research diagnostic only.**

## Data and execution

- Dataset: Dukascopy XAUUSD M1 Bid/Ask archive, 1,772,348 rows, 2021-12-28 through 2026-12-27 (UTC). Source artifact: GitHub Actions artifact 18061255273, workflow run 52315483689.
- For this experiment, the user's benchmark overrides the varying historical Ask stream: synthetic Ask = Bid + $0.20. No commission, extra slippage or latency cost is charged.
- Signals are sampled every five M1 rows after completed candles. Indicators reset at quote gaps.
- Directional setup: EMA9/EMA21/EMA50 stack, plus 10-bar EMA21 slope in the same direction (absolute normalized slope > 0.05 ATR).
- Regime features: ATR14/ATR50. Quartile cutoffs are fitted only on the first 60% training period and then frozen: Q25=0.8721, Q50=0.9838, Q75=1.1220.
- Entry: next contiguous M1 Bid open for SELL, Bid open + $0.20 for BUY.
- Exit: executable-side TP +$5 / SL -$5; if both barriers occur in one M1 bar, SL is assumed first. Maximum hold 240 contiguous M1 bars. A quote gap closes at the last executable quote. One position at a time per tested filter.
- Chronological split by dataset rows: 60% train, 20% validation, 20% test. No test-period threshold tuning.

## Results

All rows below use the same directional EMA-stack setup. The baseline allows all ATR regimes; the filtered rows restrict entries to one training-defined ATR14/ATR50 quartile.

| Filter | Split | Trades | TP first | SL first | Timeout / gap | Mean P&L | PF |
|---|---:|---:|---:|---:|---:|---:|---:|
| All regimes | Train | 9,988 | 36.54% | 39.71% | 1,560 / 811 | -$0.1919 | 0.9124 |
| All regimes | Validation | 9,787 | 46.74% | 49.81% | 93 / 245 | -$0.1689 | 0.9332 |
| All regimes | Test | 20,818 | 47.07% | 51.93% | 0 / 211 | -$0.2435 | 0.9065 |
| ATR quartile 1 (lowest) | Validation | 3,896 | 43.99% | 48.92% | 85 / 191 | -$0.2692 | 0.8931 |
| ATR quartile 1 (lowest) | Test | 6,209 | 46.53% | 51.20% | 0 / 141 | -$0.2352 | 0.9088 |
| ATR quartile 2 | Validation | 4,742 | 45.89% | 48.54% | 75 / 189 | -$0.1504 | 0.9395 |
| ATR quartile 2 | Test | 7,832 | 47.08% | 51.21% | 0 / 134 | -$0.2071 | 0.9195 |
| ATR quartile 3 | Validation | 5,077 | 45.91% | 48.87% | 82 / 183 | -$0.1618 | 0.9351 |
| ATR quartile 3 | Test | 8,164 | 48.19% | 50.41% | 0 / 115 | -$0.1079 | 0.9573 |
| ATR quartile 4 (highest) | Validation | 5,070 | 46.96% | 48.58% | 57 / 169 | -$0.0986 | 0.9602 |
| ATR quartile 4 (highest) | Test | 7,937 | 46.42% | 52.17% | 0 / 112 | -$0.2867 | 0.8905 |

The highest-volatility quartile looked best on validation but deteriorated on the untouched test. The third quartile was less negative on test but did not clear break-even and was not selected from validation. No quartile produced positive test expectancy or PF above 1.

## Directional check on the unfiltered baseline

| Direction | Split | Trades | TP first | Mean P&L | PF |
|---|---:|---:|---:|---:|---:|
| BUY | Validation | 5,392 | 46.90% | -$0.1018 | 0.9588 |
| BUY | Test | 10,285 | 45.60% | -$0.3836 | 0.8564 |
| SELL | Validation | 5,625 | 45.56% | -$0.2212 | 0.9127 |
| SELL | Test | 11,144 | 48.17% | -$0.1203 | 0.9526 |

## Interpretation

This first pass does not validate the proposed regime gate. Volatility quartiles change the trade distribution and occasionally improve a fold, but the improvement is not stable out of sample. The best validation quartile (highest ATR ratio) is not the best test quartile. The baseline and every tested quartile remain negative after the fixed $0.20 spread.

Limitations: this is a deliberately simple EMA-stack + ATR-regime probe, not the complete six-state ORACLE classifier. M1 OHLC cannot resolve the exact intraminute order of TP/SL; stop-first is conservative. The dataset is Dukascopy, not the user's broker's exact quote stream. The sample split is chronological but this first pass is not a full multi-fold walk-forward with purging. These figures are exploratory, not a production signal or a profitability claim.

**Action:** do not wire the regime filter into the production Worker, do not send alerts from it, and do not deploy it. Keep it shadow-only. A follow-up must test the actual six-state classifier with frozen rules and purged multi-fold walk-forward before reconsideration.
