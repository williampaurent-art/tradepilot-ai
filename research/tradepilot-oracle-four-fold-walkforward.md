# TradePilot ORACLE — four-fold strict TP-first walk-forward

**Decision: REJECT FOR PRODUCTION.** This is a more careful follow-up to the earlier ORACLE diagnostic. It corrects the training target so that only a TP hit before SL is positive; timeouts and quote-gap exits are always negative labels even when their realized exit PnL is slightly positive. The earlier one-split LightGBM report is therefore superseded for model-quality interpretation.

## Fixed execution assumptions
- XAUUSD fixed spread $0.20; Ask = Bid + $0.20.
- Commission $0; additional slippage $0; additional latency cost $0.
- TP +$5 / SL -$5; BUY enters Ask and exits Bid; SELL enters Bid and exits Ask.
- Signal after completed M1 close; next contiguous M1 open entry.
- Same-candle TP/SL collision: SL first.
- Maximum holding 240 contiguous M1 bars.
- Timeout or quote gap: close at last executable close; no gap bridging.
- One open position at a time within each directional replay.

## Method
- Dukascopy XAUUSD M1 Bid history: 1,772,348 bars, 2021-12-28 through 2026-12-27.
- Ask reconstructed as Bid + $0.20.
- 30 causal features: M1 EMA/ATR/RSI, normalized returns and realized volatility, candle shape, rolling highs/lows, tick-volume ratio, UTC time features, and completed UTC M5/M15 trend/slope.
- All M1 rolling calculations reset at missing-minute quote gaps. M5/M15 context uses complete UTC buckets only and resets after missing buckets.
- Separate BUY and SELL LightGBM models; 100 trees, learning rate 0.03, 15 leaves, minimum 350 samples per leaf, max_bin 31, L2 regularization 5.
- Four chronological rolling folds. Training events whose outcomes crossed the training boundary were purged. Validation events whose outcomes crossed the validation boundary were purged.
- For each fold, the top-5% probability threshold was selected on validation only and then frozen for the next untouched test interval.
- Portfolio replay is non-overlapping within each direction. PnL is in XAUUSD price units, not account-currency or lot-adjusted dollars.

## Fold-level results

### BUY

| Test interval ending | Test trades | TP-first | Mean PnL/trade | PF | Test AUC |
|---|---:|---:|---:|---:|---:|
| 2024-06-15 | 465 | 50.54% | +0.089 | 1.036 | 0.669 |
| 2024-12-12 | 397 | 46.10% | -0.362 | 0.864 | 0.643 |
| 2025-06-10 | 841 | 49.11% | -0.089 | 0.965 | 0.591 |
| 2025-12-07 | 387 | 50.39% | +0.050 | 1.020 | 0.591 |

Across the four distinct test intervals: 2,090 trades, approximate aggregate mean -$0.076 per trade, PF 0.970. Two folds are negative and two slightly positive. Not robust.

### SELL

| Test interval ending | Test trades | TP-first | Mean PnL/trade | PF | Test AUC |
|---|---:|---:|---:|---:|---:|
| 2024-06-15 | 282 | 49.29% | +0.031 | 1.013 | 0.688 |
| 2024-12-12 | 214 | 42.99% | -0.550 | 0.799 | 0.645 |
| 2025-06-10 | 184 | 49.46% | -0.054 | 0.978 | 0.641 |
| 2025-12-07 | 295 | 53.22% | +0.322 | 1.138 | 0.585 |

Across the four distinct test intervals: 975 trades, approximate aggregate mean -$0.025 per trade, PF 0.990. The last fold is positive, but the prior three do not establish stable expectancy.

## Decision
**Reject ORACLE for production.** The out-of-sample results are inconsistent, and aggregate directional profit factors remain below 1. AUC is not enough: the actual non-overlapping trade replay fails the promotion rule. Do not wire this model into the Worker, send Telegram alerts from it, or deploy it.

## Scope and caveats
- The four completed test intervals end on 2025-12-07. The remaining 2025-12-07 to 2026-12-27 period has not been evaluated by this four-fold run and remains untouched.
- Dukascopy is not the user's broker feed; $0.20 is a fixed synthetic spread benchmark.
- No commissions or additional slippage/latency are added, as requested.
- The model is a research ranker, not a calibrated probability of profit.
- Position size, contract value, and account-currency conversion are not modeled.
