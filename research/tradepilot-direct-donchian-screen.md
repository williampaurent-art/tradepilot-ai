# Direct XAUUSD M1 strategy screen — fixed $0.20 spread

**Decision: no production candidate.** This is a new local replay on the five-year Dukascopy archive. All screened rules remain research-only.

## Data and execution

- 1,772,348 XAUUSD M1 Bid bars, 2021-12-28 00:00 UTC through 2026-12-27 23:58 UTC.
- Chronological row split: train 60% (through 2024-12-24), validation 20% (2024-12-24 through 2025-12-25), test 20% (2025-12-25 through 2026-12-27).
- Signals sampled at completed UTC five-minute boundaries, after the M1 candle closes; the next contiguous M1 open is the entry.
- Synthetic Ask = Bid + $0.20, per the user's benchmark. No commission, extra slippage or latency cost.
- BUY enters Ask and exits Bid; SELL enters Bid and exits Ask.
- Fixed +$5 TP / -$5 SL from executable entry; if both barriers occur in one M1 bar, SL is assumed first. Maximum hold 240 contiguous M1 bars. A quote gap closes at the previous executable close. One position at a time per tested rule.
- EMA/ATR/RSI and rolling-window state reset at quote gaps. No missing minutes are synthetically filled.

## Main result

38 rule/configuration runs were screened across EMA pullback, RSI reclaim/pullback, ATR impulse and Donchian breakout families, including directional and volume/trend ablations.

The best validation result among configurations with at least 300 trades was **Donchian 50 + EMA20/50 trend + volume > 1.5x 20-bar average, BUY only**:
- Validation: 536 trades; 252 TP, 235 SL, 49 timeout/gap; TP-first 47.01%; mean +$0.086/trade; PF 1.037.
- Untouched test: 327 trades; 154 TP, 164 SL, 9 timeout/gap; TP-first 47.09%; mean -$0.155/trade; PF 0.939.

The next validation candidate, Donchian 20 + same trend/volume filter, BUY only:
- Validation: 638 trades; mean +$0.085/trade; PF 1.037.
- Test: 386 trades; mean -$0.044/trade; PF 0.982.

The highest test PF found by looking across all configurations was **Donchian 20 + EMA20/50 trend + volume > 1.5x, SELL only**:
- Test: 434 trades; 212 TP, 208 SL, 14 timeout/gap; TP-first 48.85%; mean +$0.065/trade; PF 1.027.
- But validation was severely negative: 725 trades; mean -$0.599/trade; PF 0.777.

That last result is not a candidate: it is selected after looking at the test and failed validation. It illustrates why selecting the best-looking test row is overfitting.

## Conclusion

No tested configuration demonstrates a stable out-of-sample edge. In particular, the validation winner deteriorates below break-even in test, while the best-looking test-only result fails validation. Do not integrate, alert from, merge into production, or deploy these rules.

## Limitations

This is a focused one-shot screen, not a fully purged multi-fold walk-forward or a broker-specific replay. M1 OHLC cannot determine the true intraminute order of TP/SL; stop-first is conservative. The fixed spread is synthetic and overrides the varying historical Ask stream. The 38-run screen creates multiple-testing risk; reported test leaders are descriptive only.
