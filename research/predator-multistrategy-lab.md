# TradePilot Predator Multi-Strategy Research Lab

Status: isolated research module; not imported by the Worker entry point.

## Purpose
Compare four independent XAUUSD scalping hypotheses without changing production:
- Trend pullback (EMA 9/21/50 alignment and closed-candle reclaim)
- Liquidity sweep and reclaim (20-bar high/low)
- Range breakout (closed candle outside the prior 20-bar range)
- Range reversion (EMA compression and RSI extreme/re-entry)

## Data contract
Pass chronological, completed M1 bars using either legacy Bid OHLC plus optional spread:
`{ time, open, high, low, close, spread? }`
or explicit Bid/Ask OHLC:
`{ time, open, high, low, close, askOpen, askHigh, askLow, askClose }`.
The `normalizeDukascopyRows` adapter converts historical rows `{ts,o,h,l,c,ao,ah,al,ac,v}` into the explicit schema. Timestamps are Unix seconds aligned to M1. Ask OHLC is used for short-side executable prices and Bid OHLC for long-side exits. If Ask OHLC is absent, the simulator uses the supplied per-bar spread or configured fallback.

## Anti-lookahead rules
- A signal is evaluated using bars through index i only.
- Simulated entry is no earlier than bar i+1 open.
- No current/future candle is used to form a signal.
- If TP and SL are touched in the same OHLC candle, SL is assumed first.
- Only one candidate is counted per candle to reduce correlated duplicate entries.
- Only one simulated position may be active at a time within each continuous market segment; eligible signals during an active position are suppressed.
- Market closures split the history into separate continuous segments. No candles are synthesized, and indicators/trades never cross a timestamp gap. Segments shorter than 80 bars are excluded from the walk-forward run.
- The report uses a chronological 60/40 development/holdout split. Trades opened in development but not closed before the boundary are excluded from development metrics and counted separately, preventing holdout prices from leaking into development outcomes.

## Costs and limitations
Default research assumptions: spread fallback 0.20 price units, 0.05 slippage per side, zero commission unless configured. These are placeholders, not broker-validated values. Prefer full broker Bid/Ask OHLC, actual commission converted to price units, and measured slippage. Dukascopy history is not the user's broker feed. OHLC cannot model tick ordering inside a bar, queue position, latency, or liquidity.

## Interpretation
Scores are heuristic evidence indices, not win probabilities. A strategy with fewer than 30 holdout trades is labelled insufficient sample. Even 30 trades are not sufficient for promotion; use rolling walk-forward across years and market regimes, multiple-cost stress tests, then prospective shadow collection. Do not select the best strategy by holdout alone; that creates selection bias.

## Isolation and safety
This module is not imported by `src/index.js`, has no network access, no Telegram integration, no broker connection, no KV/D1 writes and no order execution. It always reports `liveTrading: false`. Production configuration, secrets, bindings and risk settings are untouched.

## Direct JavaScript replay (2026-12-31)

The GitHub Actions workflow `Predator historical replay (research only)` completed successfully on branch `research/predator-multistrategy-lab`, commit `13fc3b94391501b622db62bbe7a1cdc1cc02d6a1`. The workflow executed `research/run-predator-history.mjs` directly under Node.js against the five-year archive and uploaded the report artifact. These are the direct JavaScript results; they supersede the earlier independent Python reproduction below.

Dataset: Dukascopy XAUUSD M1 Bid/Ask, 2021-12-28 through 2026-12-27; 1,772,348 rows. 1,342 continuous segments with at least 80 bars; 1,765,594 usable bars; 6,754 short-fragment bars excluded. No missing candles are synthesized. The 60/40 boundary by row index is 2024-12-24 18:12 UTC. Direct replay diagnostics report zero trades crossing the split boundary.

### Baseline costs
Actual Bid/Ask OHLC; $0.05 slippage per side; zero commission; ATR stop 1.0; target 1.5R; maximum hold 60 M1 bars; minimum heuristic score 65.

| Strategy | Development trades / PF / expectancy | Holdout trades / PF / expectancy | Holdout win rate |
|---|---:|---:|---:|
| Trend pullback | 117,817 / 0.214 / -$0.3973 | 64,196 / 0.503 / -$0.6782 | 19.94% |
| Liquidity sweep | 26,080 / 0.233 / -$0.3908 | 15,035 / 0.539 / -$0.6604 | 21.01% |
| Breakout | 49,635 / 0.218 / -$0.4162 | 27,230 / 0.486 / -$0.7785 | 20.45% |
| Range reversion | 0 / — / — | 0 / — / — | Insufficient sample |

### Higher-cost stress
$0.10 slippage per side and $0.02 commission per side.

| Strategy | Holdout trades / PF / expectancy | Holdout win rate |
|---|---:|---:|
| Trend pullback | 65,919 / 0.438 / -$0.8134 | 18.51% |
| Liquidity sweep | 15,273 / 0.475 / -$0.7927 | 19.68% |
| Breakout | 27,653 / 0.431 / -$0.9066 | 19.09% |
| Range reversion | 0 / — / — | Insufficient sample |

The direct JavaScript baseline reports 300,102 eligible signals and 273,396 overlapping signals suppressed. This is a severe overtrading warning. None of the three sufficiently sampled strategies has positive holdout expectancy or profit factor above 1. Range reversion generated no trades and has no meaningful evidence.

**Decision:** do not promote or connect any strategy to production. The 60/40 holdout has now been inspected and must be treated as consumed; it must not be used repeatedly to tune parameters. Next research must use development data only, add spread/volatility and M15/M5 context filters, and evaluate them with rolling development folds. Any final promotion decision requires a fresh untouched forward period and prospective shadow collection. These results use Dukascopy history, not the user's exact broker feed, and are not proof of broker-executable profitability.

## Earlier preliminary Python reproduction — superseded

The earlier Python reproduction was not a direct execution of the JavaScript module and produced materially different counts and metrics. It is retained only as historical research context and must not be used as the authoritative baseline. Use the direct Node report above for future comparisons.


## Experimental M15/M5/M1 filter (added 2026-12-31)

A separate research function, `runPredatorMtfFilteredWalkForward`, now tests a stricter sequence without changing the original baseline:
- M15 regime: EMA 9/21/50 alignment and close beyond EMA21 on the latest fully closed M15 candle.
- M5 confirmation: EMA 9/21 alignment and close beyond the prior fully closed M5 candle high (BUY) or low (SELL).
- M1 trigger: the existing closed-candle candidate rules; simulated execution is no earlier than the next M1 open.
- Execution-quality vetoes: spread no greater than $0.80 and no greater than 0.25 × M1 ATR; M1 ATR constrained to $0.05–$8.00.
- M5/M15 bars are built only from complete UTC-aligned contiguous M1 buckets. Incomplete buckets are ignored; indicators never cross missing-minute gaps.

These initial thresholds are hypotheses, not optimized parameters or broker-calibrated limits. The new filtered replay is added to the direct Node historical runner as a separate experiment alongside the unchanged baseline. Its comparison on the previously inspected 60/40 split is diagnostic only: that holdout is consumed and must not be used to tune filters. Use development-only rolling folds for any refinement and reserve a fresh untouched forward period for final evaluation. No filtered performance result is claimed until the updated Node replay finishes successfully.


## Direct JavaScript M15/M5/M1 filtered replay (2026-12-31)

Workflow run #6 completed successfully on commit `0343dcdd3b900a852e48bc8b73ac8db2e646a778`. Artifact: `predator-direct-node-replay`. The filtered experiment ran directly in Node.js against the same 1,772,348-row Dukascopy archive. This is a diagnostic comparison only because the chronological 60/40 holdout had already been inspected for the baseline and is therefore consumed.

Baseline costs: actual Bid/Ask, $0.05 slippage per side, zero commission.

| Strategy | Baseline holdout trades | Baseline PF | Filtered holdout trades | Filtered PF | Filtered expectancy | Filtered win rate |
|---|---:|---:|---:|---:|---:|---:|
| Trend pullback | 64,196 | 0.503 | 1,617 | 0.760 | -$0.5340 | 33.95% |
| Liquidity sweep | 15,035 | 0.539 | 24 | 0.624 | -$0.9793 | 33.33% |
| Breakout | 27,230 | 0.486 | 923 | 0.687 | -$0.7199 | 31.20% |
| Range reversion | 0 | — | 0 | — | — | — |

Filtered development results: Trend Pullback 766 trades, PF 0.709, expectancy -$0.3530; Liquidity Sweep 11 trades, insufficient sample; Breakout 543 trades, PF 0.665, expectancy -$0.4120; Range Reversion 0 trades.

Filtered replay diagnostics: 3,886 trades/signals recorded; 508,424 spread vetoes; 2,644 volatility vetoes; 42,125 M15 regime vetoes; 10,211 M5 structure vetoes; 6,418 overlapping candidates suppressed; 2 positions open at segment ends. The 508,424 spread vetoes show that the initial spread threshold is very restrictive on this data feed and needs careful broker-specific calibration rather than arbitrary loosening.

**Interpretation:** the MTF filters materially reduce trade frequency and improve holdout PF versus the baseline for Trend Pullback and Breakout, but every adequately sampled filtered strategy still has negative holdout expectancy and PF below 1. Liquidity Sweep has fewer than 30 holdout trades and is inconclusive. This is not a profitable or deployable system.

**Data governance:** do not tune thresholds against these holdout figures. They are reported for diagnosis only. Future research must use rolling folds entirely within the development period for any refinement, and then evaluate a fresh untouched forward period. The current result uses Dukascopy, not the user's broker execution feed.


## Rolling development-fold protocol (added 2026-12-31)

Added `runPredatorRollingDevelopmentFolds` to compare the baseline and M15/M5/M1 filter over five non-overlapping chronological windows drawn exclusively from the original first 60% development portion of the archive. Within each window, the first 60% is used as local warm-up/development and the final 40% is scored. The final 40% of the full five-year archive is excluded from this analysis. The runner records each fold's exact evaluation boundaries, per-strategy baseline and filtered metrics, and filter diagnostics.

This avoids repeatedly tuning on the already-consumed global holdout. Fold results have not yet been generated for this new protocol; the next direct Node replay must complete successfully before any performance conclusion is made. This is still development research, not a fresh final forward test.


### Rolling development-fold replay results (2026-12-31)

Direct Node replay completed successfully on the 1,772,348-row five-year Dukascopy archive. Five non-overlapping chronological windows were evaluated entirely inside the original first 60% development partition; the final 40% (708,940 bars) remained excluded. Each fold scored only its final 40% after a local 60% warm-up.

**Result: no strategy passed.** Baseline strategies were deeply negative in every fold. Trend Pullback baseline PF ranged 0.107–0.320; Breakout 0.120–0.293; Liquidity Sweep 0.130–0.370. Baseline expectancy remained negative throughout.

The M15/M5/M1 filter reduced trade counts substantially but did not establish robust positive expectancy:
- Trend Pullback filtered: fold PF 1.083 (45 trades, expectancy +$0.0759) in fold 1 only; folds 2–5 PF 0.510–0.775 and negative expectancy.
- Breakout filtered: all five folds negative, PF 0.324–0.828.
- Liquidity Sweep filtered: only 3 trades total across folds with any entries; statistically inconclusive.
- Range Reversion: no trades.

Filtered fold trade counts are too small for reliable confidence, and the isolated positive first-fold result is not a validated edge. Spread vetoes were approximately 63,787–66,409 per fold, confirming the current spread gate blocks most candidates. Do not loosen it without broker-specific spread and execution evidence.

**Decision:** reject all current strategies for production. The baseline's very low win rates and PF values suggest the present signal/exit formulation is not viable as coded. The MTF gate improves selectivity but does not fix the underlying expectancy. No merging, no Cloudflare deployment, and no live alerts change. Next work should audit trade-side execution, entry/exit ordering, stop/target fill assumptions and bid/ask accounting before adding further indicators; then test a materially different setup rather than tuning thresholds against these same folds.


## Adverse stop-gap execution audit (2026-12-31)

The simulator previously filled a stop at its stop price even when the next M1 candle opened beyond that stop. That understated losses on gap-through-stop events. The simulator now detects an adverse opening gap and fills at the worse executable open (Bid for long exits, Ask for short exits), then applies adverse slippage. Target gaps remain conservatively filled at the target limit with no assumed price improvement. The simulator is exported solely to permit deterministic research tests; it remains disconnected from production.

Added deterministic tests for both long and short stop gaps. Bot engine tests, full TradePilot CI, and the five-year direct Node replay all passed on commit 33000d5a95647e6e35cc774fed06e1d2ac109b43.

### Updated direct replay after gap correction

The correction changes exits, which in turn changes when the next signal can be taken. These figures supersede the earlier replay tables for this code version:

| Strategy | Baseline holdout trades | PF | Expectancy |
|---|---:|---:|---:|
| Trend pullback | 64,196 | 0.497 | -$0.6951 |
| Liquidity sweep | 15,035 | 0.532 | -$0.6780 |
| Breakout | 27,230 | 0.482 | -$0.7916 |
| Range reversion | 0 | — | — |

MTF filtered holdout after correction: Trend Pullback 1,617 trades / PF 0.760 / expectancy -$0.5342; Liquidity Sweep 24 / PF 0.624 / expectancy -$0.9797 (inconclusive sample); Breakout 923 / PF 0.687 / expectancy -$0.7199; Range Reversion 0. All adequately sampled strategies remain negative after costs.

**Decision unchanged:** no production promotion. The gap audit removed an optimistic fill assumption but did not reveal a profitable edge. The current signal hypotheses still fail. Next step is to audit the strategy directional/entry logic and the quality of the source feed, not to adjust thresholds until a backtest looks positive.


## Stop-distance / reward-risk grid and breakout candidate validation (2026-12-31)

The direct Node runner tested 25 combinations on five non-overlapping rolling folds inside the original development partition only:
- Stop distance: 0.6, 0.8, 1.0, 1.2 and 1.5 × M1 ATR.
- Target: 0.75R, 1.0R, 1.25R, 1.5R and 2.0R.
- M15/M5/M1 filters retained; $0.05 slippage per side; zero commission; same spread/volatility gates.

The best relative result among sufficiently sampled strategies was Breakout at stop 1.5 ATR / target 2R: 150 trades, net -$6.59, expectancy -$0.044 per trade. Only two of five folds were positive; one fold had only three trades. It is not a validated edge. Trend Pullback's best sampled combination was stop 1.5 ATR / target 1.5R: 237 trades, net -$38.86, expectancy -$0.164 per trade. Liquidity Sweep's apparently positive combinations had only three trades total and are statistically inconclusive. No combination passed.

Execution-cost stress for the Breakout 1.5 ATR / 2R candidate ($0.10 slippage per side and $0.02 commission per side) produced 153 trades, net -$33.88 and expectancy -$0.221 per trade.

### One-time chronological candidate check

After selecting the candidate using development-only folds, the runner evaluated stop 1.5 ATR / target 2R on the final 40% partition. This partition had already been inspected for earlier baseline settings, so this is not described as a pristine untouched holdout; it is a one-time candidate check and must not be used for further tuning.

| Strategy | Final-period trades | Net | Expectancy | PF |
|---|---:|---:|---:|---:|
| Breakout, base costs | 717 | -$419.69 | -$0.5853 | 0.831 |
| Breakout, higher costs | 719 | -$567.81 | -$0.7897 | 0.779 |

Trend Pullback also remained negative in the final period (1,139 trades, -$552.76 net, -$0.4853 expectancy, PF 0.860 at base costs). Liquidity Sweep had only 22 final-period trades and is inconclusive. No strategy passed.

### Session diagnostics

UTC-hour breakdowns are descriptive only, not a basis for selecting hours. Development-fold results showed some positive 12:00–14:00 UTC samples, but the final-period breakout sample was not consistent: 12:00 UTC was only marginally positive before higher costs (75 trades, +$7.33, PF 1.029) and negative after higher costs (-$7.38); 13:00 and 14:00 UTC were negative. Other isolated positive hours had small samples and did not repeat reliably. Do not hard-code a session filter from these observations.

### MTF candidate-selection audit

The MTF research loop was corrected to evaluate each eligible strategy candidate against its own M15/M5 directional filters before choosing the highest-scored candidate that actually passes. Previously, the highest-scored candidate could veto lower-scored candidates before their independent MTF checks. The corrected replay and both CI test workflows completed successfully. The tested grid's best breakout result did not materially change, and the negative final-period result remains.

**Decision: reject all current parameter combinations for production.** Do not promote the 1.5 ATR / 2R candidate, do not tune against the final partition, and do not change production or Cloudflare. The next research step must change the entry hypothesis itself (for example, a confirmed breakout-retest rather than immediate close-through entry), use development-only evaluation, then reserve a prospective shadow period for confirmation. All figures remain Dukascopy OHLC simulations, not broker-validated fills.
