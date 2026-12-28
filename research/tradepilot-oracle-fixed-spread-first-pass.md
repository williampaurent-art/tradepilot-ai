# TradePilot ORACLE — fixed-spread first-pass experiment

**Decision: REJECT FOR PRODUCTION. Research only.**

This experiment tests a LightGBM-based XAUUSD signal ranker against the user's execution assumptions. It is not a profitable indicator and must not be wired into production.

## Execution assumptions

- Fixed spread: **$0.20**. Ask is reconstructed as Bid + $0.20.
- Commission: $0.
- Additional slippage: $0.
- Additional latency cost: $0.
- TP: +$5; SL: -$5.
- Signal is formed after a completed M1 candle; entry is the next contiguous M1 open.
- BUY enters Ask and exits Bid. SELL enters Bid and exits Ask.
- Stop wins if TP and SL are touched in the same candle.
- Maximum holding period: 240 contiguous M1 bars.
- A quote gap closes the position at the last executable close; no gap is bridged.
- The portfolio replay permits only one open position at a time.

## Data and features

- Dukascopy XAUUSD M1 Bid history, 2021-12-28 through 2026-12-27.
- 1,772,348 source bars; 354,379 UTC M5-close signal points; 270,392 complete feature rows.
- 35 features: M1 EMA/ATR/RSI and normalized returns, candle anatomy, rolling highs/lows, volatility, tick-volume context, UTC time features, and completed UTC M5/M15 trend/slope.
- All M1 rolling/EMA/ATR calculations reset at every missing-minute quote gap.
- M5/M15 features use only complete UTC buckets and reset after missing buckets.
- Separate BUY and SELL LightGBM models.
- Chronological 60/20/20 split; training/validation event outcomes crossing the split boundary are purged. The test period is not used to select the threshold.

## Results

| Model | Split | Signals | TP-first base rate | AUC | Top 5% TP-first |
|---|---:|---:|---:|---:|---:|
| BUY | Train | 160,552 | 31.13% | 0.689 | — |
| BUY | Validation | 54,117 | 42.81% | 0.585 | 50.43% |
| BUY | Test | 54,499 | 44.40% | 0.538 | 46.84% |
| SELL | Train | 160,547 | 30.88% | 0.696 | — |
| SELL | Validation | 54,117 | 41.56% | 0.603 | 50.61% |
| SELL | Test | 54,499 | 48.16% | 0.526 | 51.21% |

### Non-overlapping portfolio replay

The top-5% probability threshold was selected on validation and then held fixed for test.

| Direction | Split | Trades | TP-first | Mean PnL/trade | Profit factor |
|---|---:|---:|---:|---:|---:|
| BUY | Validation | 1,543 | 48.28% | -$0.1681 | 0.935 |
| BUY | Test | 4,667 | 46.82% | -$0.3182 | 0.880 |
| SELL | Validation | 966 | 50.00% | $0.0000 | 1.000 |
| SELL | Test | 2,248 | 50.53% | +$0.0534 | 1.022 |
| Combined BUY/SELL | Validation | 2,253 | 49.36% | -$0.0619 | 0.976 |
| Combined BUY/SELL | Test | 6,245 | 48.34% | -$0.1657 | 0.936 |

## Interpretation

- BUY loses in both validation and test.
- SELL is flat in validation and only marginally positive in test; that is not stable evidence of an edge.
- Combined BUY/SELL selection loses in both validation and test.
- AUC deteriorates substantially from validation to test.
- **No direction or threshold qualifies for production.**

The next research iteration must improve the out-of-sample, non-overlapping expectancy across multiple chronological walk-forward folds. Until then, ORACLE remains a shadow/research concept. No production wiring, Telegram alert or Cloudflare deployment is appropriate.

## Caveats

Dukascopy is not the user's broker feed. The $0.20 spread is a fixed synthetic assumption, not a claim about actual broker quotes. No commissions or additional slippage/latency were added, as requested. Position sizing, contract value and account-currency conversion are outside this experiment.
