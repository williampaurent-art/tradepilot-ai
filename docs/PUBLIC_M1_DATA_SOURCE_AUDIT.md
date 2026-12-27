# Public M1 research data source audit

Date: 2026-12-27

This note records candidate public datasets for the **research-only** indicator comparison. It does not claim that either feed matches the user's CFD broker execution prices, and it does not authorize promotion of a strategy to production.

## Preferred gold research input: XAU/USD ticks, CC BY 4.0

- Dataset: `CarlosSilva1/xauusd-ticks` on Hugging Face.
- Declared licence: Creative Commons Attribution 4.0 (CC BY 4.0); the dataset card explicitly permits commercial use with attribution.
- Declared coverage: 2021-05-24 through 2026-05-22/24.
- Declared size: 286,823,542 tick rows, about 2.65 GB, Parquet.
- Fields: UTC millisecond timestamp, bid price, ask price, bid volume, ask volume.
- Use: aggregate ticks into M1 bid/ask OHLC bars; preserve spread observations and source provenance. Do not treat tick volume as centralized market volume.
- Attribution requested by the dataset card: Silva, C. (2026). XAU/USD Tick Data (May 2021 – May 2026) [Data set]. Hugging Face. https://huggingface.co/datasets/CarlosSilva1/xauusd-ticks
- Important limitation: the card describes a reconstructed broker feed for research; it is not guaranteed to match Ultima Markets or any other broker's CFD quote stream. The dataset card's licence/provenance are publisher declarations and should be retained with any derivative research output.

## Preferred five-year BTC research input: BTCUSDT perpetual futures, MIT

- Dataset: `ResearchRL/diffquant-data` on Hugging Face.
- Declared licence: MIT.
- Declared coverage: 2021-01-01 through 2025-12-31 UTC.
- Declared size: 2,629,440 M1 bars, 40.6 MB compressed NPZ.
- Instrument: Binance USDⓈ-M BTCUSDT perpetual futures (not BTC/USD spot and not a broker CFD).
- Publisher-reported QA: no gaps, duplicates, OHLC violations or negative prices; 213 zero-volume bars retained.
- Use: suitable for a separate BTC perpetual-futures candidate comparison. It must not be presented as BTCUSD spot or as validation of broker CFD execution costs.
- Dataset page: https://huggingface.co/datasets/ResearchRL/diffquant-data
- Citation: Kolesnikov, Y. (2026). BTCUSDT 1-Min Futures — 5-Year Research Dataset (2021–2025) [Data set]. Hugging Face.

## Execution and evaluation constraints

1. Keep XAUUSD and BTCUSDT as separate experiments. Never combine their price units or rank their raw P&L against each other.
2. XAU execution modelling should use the tick-derived bid/ask spread per bar, not a guessed constant spread. Signals are generated at a completed M1 close and entered no earlier than the next M1 open.
3. BTCUSDT source is a perpetual-futures feed. The dataset card does not provide funding rates, order-book depth, or broker-specific commission/spread. Add conservative, explicit sensitivity scenarios and label them hypothetical until independently calibrated.
4. Use the existing causal candidate builders and the shared purged chronological walk-forward engine. Freeze candidate definitions before the untouched holdout; do not optimize parameters on the holdout.
5. Report fold-by-fold net expectancy, profit factor, drawdown, trade count, exposure, costs, and stability across cost scenarios. A candidate is not a winner merely because its aggregate average is positive.
6. No raw third-party data is committed to this repository. No production alert logic, Telegram behaviour, or execution path is changed by this source audit.
7. These datasets are research proxies only. Before claiming broker-level performance, repeat the evaluation on permitted target-broker history with actual contract specifications, spread, slippage, commissions, and server-time alignment.

## Source pages

- XAU/USD dataset card: https://huggingface.co/datasets/CarlosSilva1/xauusd-ticks
- BTCUSDT dataset card: https://huggingface.co/datasets/ResearchRL/diffquant-data
