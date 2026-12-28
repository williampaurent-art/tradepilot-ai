# ORACLE late-period supplementary check (lower-complexity model)

**Status: exploratory only; not directly pooled with the primary four-fold run.**

To inspect the remaining history after the four 100-tree folds, two additional chronological test windows were run using a smaller 50-tree LightGBM configuration to fit within the available research runtime. The spread/TP/SL/label/feature/quote-gap rules stayed the same, but the model capacity changed; these results must be treated as supplementary, not as identical replications of the primary four-fold experiment.

## Fixed execution assumptions
- Fixed spread $0.20; commission $0; extra slippage $0; extra latency $0.
- TP +$5 / SL -$5; BUY Ask entry/Bid exit; SELL Bid entry/Ask exit.
- Strict target: 1 only when TP is reached before SL; SL, timeout and gap are 0.
- Max 240 contiguous M1 bars; stop first on same-bar collision; gap/timeout close at last executable quote.
- One open trade at a time per directional replay.

## Fold 5 — test interval ending 2026-06-05
| Direction | Test trades | TP-first | Mean PnL/trade | PF | AUC |
|---|---:|---:|---:|---:|---:|
| BUY | 1,493 | 49.83% | -$0.014 | 0.995 | 0.527 |
| SELL | 686 | 50.44% | +$0.044 | 1.018 | 0.538 |

## Fold 6 — test interval ending 2026-12-02
| Direction | Test trades | TP-first | Mean PnL/trade | PF | AUC |
|---|---:|---:|---:|---:|---:|
| BUY | 844 | 49.88% | -$0.012 | 0.995 | 0.565 |
| SELL | 441 | 47.85% | -$0.215 | 0.917 | 0.532 |

## Interpretation
Neither direction demonstrates a repeatable advantage in these late-period checks. The modest SELL result in fold 5 reverses in fold 6. BUY is approximately flat but still below break-even in both. The model's ranking quality also weakens in these periods.

These two folds do not rescue ORACLE and do not authorize production use. They are reported separately because the model used 50 trees rather than the 100 trees used in the primary four-fold report. The six-month test ending 2026-12-02 leaves the final 2026-12-02 through 2026-12-27 tail outside this run.

**Decision remains: REJECT FOR PRODUCTION.**
