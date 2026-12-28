# TradePilot Volatility-Exhaustion + 15m Pressure Gate — corrected replay

**Status: experimental shadow candidate only. No demonstrated durable edge.**

## Scope and reproducibility

Replay was rerun locally from the archived Dukascopy XAUUSD M1 file (1,772,348 rows; 2021-12-28 00:00 UTC to 2026-12-27 23:58 UTC). The implementation uses Wilder-smoothed ATR14, ATR50 and RSI14 with SMA initialization, reset at every missing-minute gap. The latest 200 contiguous M1 bars are required.

Chronological elapsed-time splits:
- Train: through 2024-12-27 14:22:48 UTC.
- Validation: 2024-12-27 14:22:48 to 2025-12-27 19:10:24 UTC.
- Test: after 2025-12-27 19:10:24 through the available final bar.

Signal is evaluated only after an M1 candle closes on a UTC M5 boundary. The session gate uses the candle **close** time, 13:00–20:59 UTC. Entry is next contiguous M1 open. BUY entry = next Bid open + $0.20 fixed spread; exit = Bid. Commission, extra slippage and extra latency cost are zero. TP +$5 / SL -$5. Same-bar collision resolves as SL first. Maximum hold 240 contiguous M1 bars; gaps close at last executable Bid. One position at a time; split-crossing trades are purged.

## Pattern and selected guards

Base volatility-exhaustion motif:
- ATR14 / ATR50 > 1.30
- RSI14 in (30,45]
- signal candle close location in (0.40,0.60]

Validation-selected guards:
- Signal candle closes between 13:00 and 20:59 UTC.
- 15-minute close-to-close return, normalized by signal ATR14, must be greater than -3.0 ATR. This blocks BUY signals during the strongest immediate sell pressure.

No model probability is produced; the detector emits BUY or WAIT and is SHADOW_ONLY.

## Recomputed results

All figures below are from this same local replay and split definition.

### Base motif without session or pressure guards

| Split | Trades | TP | SL | TP-first | Mean P&L/trade | PF |
|---|---:|---:|---:|---:|---:|---:|
| Train | 324 | 129 | 128 | 50.19% | -$0.025 | 0.988 |
| Validation | 99 | 65 | 32 | 67.01% | +$1.656 | 2.009 |
| Test | 110 | 59 | 51 | 53.64% | +$0.364 | 1.157 |

### Add 13:00–20:59 UTC session gate

| Split | Trades | TP | SL | TP-first | Mean P&L/trade | PF |
|---|---:|---:|---:|---:|---:|---:|
| Train | 98 | 49 | 43 | 53.26% | +$0.293 | 1.132 |
| Validation | 41 | 26 | 15 | 63.41% | +$1.341 | 1.733 |
| Test | 35 | 21 | 14 | 60.00% | +$1.000 | 1.500 |

### Add 15-minute sell-pressure gate (return > -3 ATR)

| Split | Trades | TP | SL | TP-first | Mean P&L/trade | PF |
|---|---:|---:|---:|---:|---:|---:|
| Train | 59 | 28 | 26 | 51.85% | +$0.150 | 1.067 |
| Validation | 23 | 16 | 7 | 69.57% | +$1.957 | 2.286 |
| Untouched test | 18 | 12 | 6 | 66.67% | +$1.667 | 2.000 |

The filtered test's approximate 95% Wilson interval for 12/18 TP-first is 43.7%–83.7%, still very wide and includes 50%. The one-sided exact binomial test against a 50% TP-first null gives p = 0.119; this small sample does not establish that the true TP-first rate exceeds 50%. The test sample is only 18 trades. Quarterly filtered test:
- 2026 Q1: 5 trades, 3 TP / 2 SL, PF 1.50.
- 2026 Q2: 1 trade, 0 TP / 1 SL, PF 0.
- 2026 Q3: 5 trades, 4 TP / 1 SL, PF 4.00.
- 2026 Q4 through Dec 27: 7 trades, 5 TP / 2 SL, PF 2.50.

The Q2 pressure diagnosis is descriptive, not proof: five of the six session-gated Q2 trades were stopped, and the 15-minute returns were strongly negative. The new guard leaves only one Q2 trade, which also loses. Do not interpret the aggregate PF 2.0 as stable profitability.

## Fixed-rule calendar-year robustness diagnostic

Applying the exact same fixed session + volatility-exhaustion + 15m pressure rule to the entire archive gives:

| Calendar year | Trades | TP | SL | TP-first | Mean P&L/trade | PF |
|---|---:|---:|---:|---:|---:|---:|
| 2022 | 12 | 6 | 4 | 60.0% | +$0.91 | 1.54 |
| 2023 | 20 | 8 | 10 | 44.4% | -$0.58 | 0.77 |
| 2024 | 26 | 14 | 11 | 56.0% | +$0.56 | 1.26 |
| 2025 | 23 | 16 | 7 | 69.6% | +$1.96 | 2.29 |
| 2026 | 18 | 12 | 6 | 66.7% | +$1.67 | 2.00 |

This is a robustness diagnostic, not five independent out-of-sample tests: 2025 was the validation period used to choose the session and pressure gates; only 2026 is the untouched test. 2023 is a clear losing year and demonstrates regime instability. Counts are low in every year.

## Decision

The 15-minute sell-pressure guard improves the small validation and test samples versus the session-only candidate, but it does not eliminate Q2 weakness and has only 18 untouched test trades. The exact test also fails to reject a 50% TP-first rate at the 5% level. Keep it shadow-only. No production integration, live Telegram alerts, order execution, merge to production or Cloudflare deployment. Require additional untouched rolling windows and a larger trade sample before reconsideration.
