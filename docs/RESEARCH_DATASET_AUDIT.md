# Research dataset audit — XAUUSD and BTC/USD

Last reviewed: 2026-12-27.

## Purpose

This document records candidate public feeds for internal indicator research. A source is not accepted merely because its README claims high coverage. Every imported file must pass the repository OHLCV validator, timestamp/duplicate/gap checks, and an independent spot-check before any performance conclusion is published.

## XAUUSD — GetData free sample

- Repository: https://github.com/getdata-finance/xauusd-1m-ohlcv-metals-historical-data
- File advertised: `XAUUSD_1m.csv`
- Advertised sample: 179,662 M1 rows, 2026-03-26 through 2026-09-25 (the public README reports this sample; the GitHub Pages page may show a refreshed, different sample window).
- Columns: UTC datetime, open, high, low, close, tick volume.
- Source methodology: GetData says bars are built from broker CFD mid-quotes collected from FXCM and Capital.com; volume is quote-update activity, not centralized exchange volume.
- Important: this is not exchange gold, not an Ultima feed, and not a bid/ask tick archive. The file does not provide historical spread/slippage.
- License gate: the repository's MIT LICENSE covers the software/documentation text; it does not by itself establish a license to redistribute the OHLCV dataset. GetData's published data terms describe the standard paid license as purchaser-only, personal research/backtesting, with no redistribution, team sharing, or embedding in commercial products. The free sample's exact data-use grant must be confirmed before treating it as a commercial-product input.
- Status: candidate for controlled internal evaluation only after acquiring the sample and confirming permitted use. Do not commit raw bars to this repository or package them with TradePilot.

## BTC/USD — Bitstamp community archive

- Repository: https://github.com/ff137/bitstamp-btcusd-minute-data
- Advertised archive: BTC/USD M1 from 2012-01-01 through 2025-01-07; the repository also publishes separate updates/releases.
- Columns: UTC timestamp, OHLC, volume.
- Provenance: Bitstamp spot candles, not a CFD quote stream. No spread or broker execution costs are included.
- License/provenance: the repository source manifest identifies the historical data's upstream Kaggle source and CC BY-SA 4.0. Preserve attribution and share-alike obligations for any permitted adaptations; verify current repository and upstream terms before use.
- Data-quality caveat: spot BTC has continuous weekend trading, but provider outages and missing intervals still need to be modeled explicitly. Do not forward-fill missing bars or invent candles.
- Status: candidate for research, not a direct substitute for a CFD BTCUSD feed or a commercial redistribution license.

## Acceptance protocol before ranking indicators

1. Obtain the actual sample bytes from the provider's published download.
2. Record the exact URL, retrieval date, file hash, source/version, license text and attribution.
3. Parse timestamps as UTC and validate strict chronology, duplicate timestamps, OHLC integrity, zero/flat bars, expected session gaps and volume semantics.
4. Keep a chronological development segment and untouched final holdout. Never tune parameters on the holdout.
5. For XAUUSD, run spread/slippage stress scenarios because OHLCV has no historical bid/ask spread. Report results separately by cost scenario.
6. For BTCUSD, account for exchange fees, spread and slippage separately; do not treat volume as trade direction.
7. Compare every candidate on identical bars, entry/exit assumptions and costs. Report trade count, net expectancy, profit factor, max drawdown, confidence interval and fold-by-fold stability.
8. No strategy is promoted to production solely from a single feed or one aggregate win rate.

## Current conclusion

No candidate is declared a winner. The XAUUSD free sample is a plausible first test dataset but has not yet been downloaded, hash-verified, or permission-cleared for commercial product use in this environment. The BTC/USD archive is a separate spot-market source with distinct licensing and execution assumptions. No raw market data is stored in this repository.
