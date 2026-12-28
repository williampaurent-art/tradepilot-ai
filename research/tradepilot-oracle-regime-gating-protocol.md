# TradePilot ORACLE regime-gated research

## Purpose
The previous ORACLE ranker did not establish positive stable expectancy. This iteration adds a deliberately conservative regime classifier as a **context filter**, not as a trade signal. It must not be interpreted as a proven edge until independently backtested.

## Regimes
- **TREND**: M5 and M15 trend signs align, M1 EMA structure and recent normalized returns show persistence, and volatility is not compressed. Direction is permitted only in the aligned M5 direction.
- **EXPANSION**: ATR(14)/ATR(50) >= 1.35 and current M1 range >= 0.8 ATR. Directional setup is permitted only if M5/M15 align.
- **RANGE_COMPRESSION**: ATR ratio <= 0.78 or trend score < 0.30. No directional setup.
- **CHAOTIC**: ATR ratio >= 2.2 or 30-bar realized volatility >= 0.0025. No directional setup.
- **TRANSITION**: mixed conditions not meeting the above. No directional setup.
- **UNKNOWN**: missing/non-finite required inputs. Fail closed.

Thresholds are initial research hypotheses, not optimized or calibrated probabilities. They must be evaluated unchanged on multiple chronological out-of-sample folds. Do not tune them against final test outcomes.

## Implementation
- `src/tradepilot-oracle-regime.js` exports `classifyOracleRegime` and `oracleRegimeAllowsDirection`.
- Missing/non-finite features return UNKNOWN and block directional setups.
- Regime classification is direction-neutral; the directional helper only permits BUY when M5 trend is positive and SELL when M5 trend is negative, and only when the regime itself allows a directional setup.
- `tests/tradepilot-oracle-regime.test.mjs` covers missing data, trend alignment, expansion, chaos, compression and transition.

## Required experiment before promotion
Run this filter against the existing fixed-spread event labels and compare:
1. Baseline ORACLE ranker without regime gating.
2. TREND-only, EXPANSION-only, and TREND+EXPANSION gates.
3. BUY and SELL separately and combined.
4. Non-overlapping portfolio replay with TP +$5 / SL -$5, $0.20 fixed spread, $0 commission, $0 extra slippage and $0 extra latency.
5. Multiple chronological walk-forward folds, with threshold selection only on validation.
6. Report excluded signal percentage, trade count, TP-first rate, mean PnL, profit factor, max drawdown, and results by year/session.

Promotion requires positive non-overlapping expectancy and PF > 1 in multiple consecutive unseen folds, with adequate trades and no single fold/session/direction carrying the result. A classifier test passing only verifies code behavior; it does not prove trading edge.

## Safety boundary
Research/shadow only. No production Worker wiring, Telegram alerts, or order execution. Dukascopy is not the user's broker feed; $0.20 is a synthetic fixed-spread assumption.
