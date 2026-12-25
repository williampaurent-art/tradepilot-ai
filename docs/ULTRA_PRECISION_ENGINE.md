# TradePilot — XAUUSD alert policy

## Fixed TP/SL precision policy
- The XAUUSD Quantum Scalper uses a fixed +5.00 / -5.00 price movement from the executable entry quote (BUY at ask, SELL at bid). It is not a $5 account profit/loss target.
- ATR does not change those distances. ATR, spread, volatility, structure, data quality and macro conditions are used to reject unsuitable entries.
- A technical setup without validated statistical evidence is PAPER_ONLY and must not be presented as a proven 98% opportunity.
- CONFIRMED requires a matching cost-adjusted out-of-sample calibration for strategy XAUUSD_FIXED_5_TP_SL_V1, at least 100 observations and a Wilson 95% lower bound of at least 98%. If that evidence is absent, stale, in-sample, or mismatched, the engine abstains from an actionable entry.


## Product contract

- Instrument: XAUUSD for the primary gold entry engine; BTC/USD has its independent observation radar.
- Signal delivery: Telegram for technically confirmed BUY/SELL entries and separately labelled preformation/live-impulse observations.
- Execution: manual by the user; no broker order placement.
- Default posture: abstain whenever required live data, spread checks, M1 trigger or structural risk plan is invalid.
- No daily alert quota. The 10–15/day objective is indicative only and must never manufacture trades or lower safety checks.

## Confirmed entry alert gate

The scheduled XAUUSD entry engine uses the base technical confirmation threshold (CONFIG.MIN_SCORE, currently 55/100). This is not a win probability. A Telegram BUY/SELL entry alert still requires all of the following:

1. Valid market analysis and fresh, continuous market data.
2. A directional candidate that passes the base technical score.
3. A confirmed M1 directional candle or valid structural retest.
4. Spread no greater than the configured spread/ATR limit.
5. A validated structural trade plan with explicit stop-loss and take-profit.
6. No blocking opposing-reversal guard.
7. A fresh live quote and valid market session.

ACHAT MAINTENANT and VENTE MAINTENANT are reserved for these technically confirmed entry setups. No real order is sent.

## Ultra Precision is a quality tier, not a second entry veto

Ultra Precision keeps its stricter research criteria (score 85, multi-timeframe confluence, higher-timeframe alignment and a mature historical sample with a Wilson lower bound). Those criteria determine whether a setup is labelled statistically qualified. They do not retroactively downgrade an entry that has already passed the base technical, spread, trigger and structural-plan checks.

When historical evidence is insufficient, the alert remains explicitly marked as not yet statistically qualified. It must not be presented as having a calibrated win probability or proven profitability.

## Preformation and impulse observations

The observation radar has three distinct states:
- PRÉFORMATION / PRÉ-ALERTE: multi-factor compression and leading pressure are present, but no entry is authorized.
- IMPULSION LIVE CONFIRMÉE: a fresh quote shows a sufficiently strong displacement and the detection has hard directional confirmation. This warns that a move is underway; it is not permission to chase an extended price.
- ACHAT MAINTENANT / VENTE MAINTENANT: only the separate entry engine can issue these after the M1 trigger and structural plan pass.

Telegram delivery is deduplicated and cooled down. A notification never authorizes automatic execution.

## Statistical qualification and rollout

Historical samples use observed OHLC candles and approximate mid prices; they do not fully model broker-specific bid/ask history, commissions, latency or slippage. Wilson confidence bounds describe uncertainty in the observed sample and are not guarantees of future performance.

Before treating the system as a live decision aid:
- run historical backtests with out-of-sample periods and walk-forward validation;
- include realistic spread, commission, swap and slippage assumptions;
- compare the feed against the exact MT5 broker symbol and contract specification;
- run shadow/paper alerts and reconcile every result;
- monitor feed outages, missing bars, duplicate alerts and Telegram delivery failures.

## Safety

- liveTrading remains false.
- No order API, MT5 trade operation or broker write permission is introduced.
- A Telegram message is an analysis alert, not a guaranteed profitable instruction.
- Do not increase position size based on a score or historical win rate alone.