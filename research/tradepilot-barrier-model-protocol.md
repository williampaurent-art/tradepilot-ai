# TradePilot Barrier Model — Research Protocol

## Objective
Research whether XAUUSD M1/M5/M15 market state contains a repeatable, executable edge for reaching +5.00 price units before -5.00 from the next executable entry. This is a research candidate, not a claim of a profitable indicator.

## Why the current Predator is rejected
The gap-aware five-year replay in PR #170 reports negative validation and audit-test expectancy for score thresholds 60 and 70. Do not tune those thresholds further or present its confluence score as a probability.

## Candidate: Barrier Outcome Model (BOM)
Replace hand-weighted indicator votes with a supervised, event-labelled model. At each eligible completed M1 close:
1. Build features only from completed, contiguous M1 bars and fully closed UTC-aligned M5/M15 bars.
2. Enter at the next contiguous M1 open: BUY at Ask, SELL at Bid.
3. Label the event by which executable barrier is reached first: TP, SL, or timeout/gap. If both barriers occur in one M1 bar, count SL first unless finer tick data establishes ordering.
4. Predict separate BUY and SELL barrier outcomes; do not force a trade when neither side has adequate calibrated edge.

## Feature families to test (ablation, not blind stacking)
- Trend: EMA9/21/50 slopes and separations normalized by ATR; M5/M15 alignment.
- Momentum/quality: RSI change, MACD histogram slope, ADX and directional movement.
- Volatility: ATR level and change, range expansion/compression, realized volatility.
- Candle/auction: body-to-range, upper/lower wick ratios, close location, gap/continuity flags.
- Structure: rolling high/low distance, breakout/reclaim state, swing displacement.
- Execution: contemporaneous spread, spread/ATR, session and time-of-day. Never use future quote information.

## Leakage and sampling controls
- Chronological train/validation/test splits; keep all observations from an event in one split.
- Purge overlapping label windows at split boundaries and apply an embargo at least as long as the maximum holding horizon.
- Fit scalers, feature selection, calibration and thresholds on training data only; tune on validation only.
- Keep the final test sealed until the model and threshold are frozen.
- Use walk-forward folds and report stability by year, session, BUY/SELL, volatility regime and spread bucket.
- Avoid random row splits and avoid treating overlapping signal rows as independent observations.

## Baselines and acceptance
Compare against always-WAIT, simple directionless entry, and the rejected Predator. Report coverage, TP-first rate, SL rate, timeout/gap rate, expectancy, profit factor, drawdown, calibration/reliability, and confidence intervals.
Deduct observed Bid/Ask spread and separately stress realistic commission, slippage and latency. If broker-specific costs are unavailable, clearly label cost assumptions and do not claim deployability.
Reject the model if validation edge is not positive after costs, if the final test materially degrades, if the result depends on a tiny number of trades, or if calibration/coverage is unstable.

## Product safety
The model outputs BUY / SELL / WAIT analysis only. It must not place orders or be connected to production alerts until it passes the full protocol and a separate paper-shadow stage.
