# Quantum Scalper — research, validation and safety gates

## Product configuration
- Instruments: XAUUSD and BTC/USD.
- Horizon: M1 trigger, M5 execution context, M15 confirmation, H1 directional context.
- Alerts: frequent opportunities, selective confirmation, six-minute duplicate cooldown.
- Risk plan: ATR/structure stop with bounded 1.2–1.8 reward/risk.
- Execution: manual signal / paper research only. No broker order execution.

## Signal engine
`src/quantum-scalper-engine.js` consumes validated timeframe analyses and a fresh bid/ask quote. It does not fetch prices, send Telegram messages or execute orders. Its setup score is a heuristic confluence index, never a win probability.

## Outcome evaluation
`src/quantum-scalper-validation.js` evaluates only candles that occur after the signal, in chronological order. If a single OHLC candle touches both stop and target, it assumes the adverse stop was hit first because OHLC data cannot establish intrabar order. Round-trip costs are deducted in instrument price units. Expired positions are marked to their last close, not silently counted as target hits.

## Performance reporting and promotion gates
`src/quantum-scalper-statistics.js` reports observed net R, expectancy, profit factor, drawdown, loss streaks and a Wilson 95% interval for observed win rate. It deliberately separates in-sample research from out-of-sample evidence.

The default gate requires at least 100 closed out-of-sample trades, positive net expectancy, profit factor >= 1.2 and max drawdown <= 10R. Passing only makes a strategy a candidate for supervised forward paper trading. It never enables live execution.

## Required next integration steps
1. Build a timestamp-safe historical replay that calls the signal engine only with data available at each historical decision time.
2. Use chronological train/validation/test splits; keep a final untouched holdout and avoid tuning on it.
3. Include bid/ask spread, commission, slippage, rejected fills, gaps and realistic execution latency.
4. Persist immutable signal snapshots and source/provenance metadata.
5. Connect XAUUSD and BTC/USD only through separately validated price feeds and instrument-specific precision/contract metadata.
6. Run forward paper trading long enough to cover different market regimes.
7. Keep real-order execution disabled.

No backtest or score can guarantee a win rate or future profitability.


## Split isolation safeguard
The historical snapshot replay clips each trade's outcome candles at the next chronological split boundary. Training outcomes cannot consume validation or final-test candles; validation outcomes cannot consume final-test candles. Trades that have not reached TP/SL and do not have a full evaluation horizon before the boundary remain pending and are not counted as closed results. This reduces sample size deliberately rather than contaminating the holdout.


## Transaction-cost scenarios
`src/quantum-scalper-execution-costs.js` estimates round-trip friction in instrument price units from observed bid/ask (or an explicitly configured fallback spread), two-sided slippage, round-trip cash commission converted through caller-supplied contract value and lot size, an adverse latency move, and an optional stress surcharge. The historical replay can apply a separate cost model per instrument; a signal snapshot may carry its contemporaneous `quote: { bid, ask }`.

Do not reuse one instrument's contract conversion for another. Populate cash value per price unit per lot, lot size, commission schedule, and spread/slippage assumptions from the actual broker's contract specification and timestamped observations. If those inputs are unknown, label the result as a scenario estimate—not a broker-accurate backtest. The latency adverse move is an explicit stress input, not a measured fill simulation.


## Economic-calendar alert guard
The existing alert engine keeps the economic calendar advisory by default. Setting the Worker environment variable `REQUIRE_ECONOMIC_CALENDAR_FOR_ALERTS=true` opts into a fail-closed guard: a missing API key, provider error, stale fallback cache, or active blackout window downgrades a confirmed alert so the Telegram/cron confirmation path cannot notify it. Only a verified, non-blackout calendar context passes. Keep this setting disabled until the Finance Calendar API key and returned event timestamps have been independently validated in the target environment. This guard affects alerts only; it does not place or manage orders.
