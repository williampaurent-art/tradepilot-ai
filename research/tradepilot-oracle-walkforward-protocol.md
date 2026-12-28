# TradePilot ORACLE — multi-fold walk-forward protocol

## Purpose
Test whether the experimental ORACLE feature set has a stable out-of-sample ability to rank XAUUSD signals for **TP +$5 before SL -$5**. This is research only; no production wiring is allowed by this protocol.

## Fixed execution assumptions
- Fixed spread: $0.20. Ask = Bid + $0.20.
- Commission: $0.
- Additional slippage: $0.
- Additional latency cost: $0.
- BUY entry: next contiguous M1 Ask open; BUY exit: Bid.
- SELL entry: next contiguous M1 Bid open; SELL exit: Ask.
- TP: +$5; SL: -$5.
- Same-candle TP/SL collision: SL first.
- Maximum holding: 240 contiguous M1 bars.
- On quote gap or timeout, close at the last executable quote; never bridge missing bars.
- Portfolio replay: one open position at a time.

## Features
Only features available at a completed M1 signal close may be used. M1 rolling indicators reset at every missing-minute quote gap. M5/M15 context must use complete UTC buckets and reset its EMA state after a missing bucket. No future candle, incomplete higher-timeframe bar, or outcome information may enter a feature.

## Label
The supervised target is strictly **1 if TP is reached before SL**, and **0 for SL, timeout, or quote-gap termination**. Timeout/gap realized PnL is retained separately for the portfolio replay; a profitable timeout is not relabelled as a TP-first success.

## Walk-forward
Use multiple chronological folds. For each fold:
1. Fit preprocessing/model on training only.
2. Purge training events whose outcome crosses the training boundary.
3. Select a score threshold on validation only.
4. Freeze model and threshold; report the next untouched test interval.
5. Report both event-level AUC/TP-first base rate and a non-overlapping portfolio replay with trade count, TP-first rate, mean PnL, and profit factor.
6. Never use the final test fold to select features, model settings, or thresholds.

## Promotion rule
No production promotion unless multiple consecutive out-of-sample folds show positive non-overlapping expectancy and profit factor above 1 after the declared execution assumptions, with adequate sample size and no single fold/session/direction carrying the entire result. AUC or a high TP-first percentage alone is insufficient.

## Caveats
Dukascopy history is not the user's broker feed. A fixed $0.20 spread is a synthetic benchmark. These assumptions are not a guarantee of actual fills or profitability.
