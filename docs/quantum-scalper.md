# Quantum Scalper — implementation foundation

## Product configuration
- Instruments: XAUUSD and BTC/USD.
- Trading horizon: M1 trigger, M5 execution context, M15 confirmation, H1 directional context.
- Alert cadence: frequent opportunities, but only confirmed setups; 6-minute duplicate cooldown policy.
- Risk plan: adaptive ATR/structure-based stop and a bounded 1.2–1.8 reward/risk target.
- Execution: Telegram/manual signal only. No broker order execution.

## Engine contract
`src/quantum-scalper-engine.js` exports `buildQuantumScalpingSignal`. It consumes already-computed, quality-approved timeframe analyses and a fresh bid/ask quote. It never fetches market data, sends Telegram messages, or executes orders.

The engine fails closed if M1/M5/M15 data is missing, quote age exceeds 60 seconds, spread/ATR exceeds 0.20, ATR is invalid, or a current high-risk macro window is flagged. It combines three evidence families (trend context, momentum, and structure/liquidity) to avoid counting correlated indicators as independent votes.

The setup score is a heuristic confluence index, **not** a win probability. Adaptive SL uses M5 ATR, M1 noise and recent M5 structural extremes; if the structural invalidation requires more than 1.8 × M5 ATR, the setup is rejected. TP is derived from a bounded 1.2–1.8 reward/risk multiple.

## Important integration gates
This is an isolated, tested foundation and is intentionally not wired into the production Telegram or Cron pipeline yet. Before activation:
1. Implement and verify a distinct, licensed/fresh BTC/USD OHLC + quote source; the current Worker configuration is XAUUSD/BiQuote-specific.
2. Add instrument-specific source normalization and price precision/contract metadata.
3. Integrate the returned candidate into the existing Telegram formatter only after tests and replay/backtest validation.
4. Persist immutable signal snapshots and evaluate outcomes including spread, slippage and commissions.
5. Keep real-order execution disabled.

A signal is not a guarantee of profit. Run historical replay and forward paper trading before using alerts in live decisions.
