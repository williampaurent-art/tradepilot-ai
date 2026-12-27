from pathlib import Path
import csv, json
import numpy as np
import pandas as pd
import pyarrow.parquet as pq

root = Path("data/xauusd-ticks")
files = sorted(root.rglob("*.parquet"))
if not files:
    raise SystemExit("No Parquet tick files found")
parts = []
total_ticks = 0
for n, path in enumerate(files, 1):
    table = pq.read_table(path, columns=["timestamp", "bid_price", "ask_price"])
    frame = table.to_pandas()
    if frame.empty:
        continue
    raw_ts = frame["timestamp"]
    if pd.api.types.is_integer_dtype(raw_ts.dtype):
        ts = pd.to_datetime(raw_ts, unit="ms", utc=True)
    else:
        ts = pd.to_datetime(raw_ts, utc=True)
    bid = frame["bid_price"].to_numpy(dtype="float64")
    ask = frame["ask_price"].to_numpy(dtype="float64")
    if not np.isfinite(bid).all() or not np.isfinite(ask).all() or (bid <= 0).any() or (ask < bid).any():
        raise SystemExit(f"Invalid bid/ask values in {path}")
    # Pandas may preserve the Parquet millisecond resolution; normalize explicitly
    # before converting to integer epoch nanoseconds for minute bucketing.
    ts = ts.dt.as_unit("ns")
    ns = ts.astype("int64").to_numpy()
    if ns.size and (ns.min() < 1_000_000_000_000_000_000 or ns.max() > 2_000_000_000_000_000_000):
        raise SystemExit(f"Timestamp conversion did not produce nanoseconds since epoch in {path}")
    order = np.argsort(ns, kind="stable")
    ns, bid, ask = ns[order], bid[order], ask[order]
    minute = (ns // 60_000_000_000) * 60_000
    mid = (bid + ask) / 2.0
    spread = ask - bid
    work = pd.DataFrame({
        "minute": minute, "tick_ts": ns, "mid": mid, "spread": spread,
        "bid": bid, "ask": ask
    })
    grouped = work.groupby("minute", sort=True).agg(
        first_ts=("tick_ts", "min"), last_ts=("tick_ts", "max"),
        open=("mid", "first"), high=("mid", "max"), low=("mid", "min"),
        close=("mid", "last"),
        bid_open=("bid", "first"), bid_high=("bid", "max"), bid_low=("bid", "min"), bid_close=("bid", "last"),
        ask_open=("ask", "first"), ask_high=("ask", "max"), ask_low=("ask", "min"), ask_close=("ask", "last"),
        spread_sum=("spread", "sum"),
        ticks=("spread", "size")
    ).reset_index()
    parts.append(grouped)
    total_ticks += len(frame)
    del frame, table, work, grouped
    if n % 50 == 0:
        print(f"Processed {n}/{len(files)} Parquet files; {total_ticks:,} ticks")

minute_rows = pd.concat(parts, ignore_index=True)
minute_rows.sort_values(["minute", "first_ts", "last_ts"], inplace=True)
minute_rows["spread_weighted"] = minute_rows["spread_sum"]
minute_rows["spread_ticks"] = minute_rows["ticks"]
final = minute_rows.groupby("minute", sort=True).agg(
    open=("open", "first"), high=("high", "max"), low=("low", "min"),
    close=("close", "last"),
    bid_open=("bid_open", "first"), bid_high=("bid_high", "max"), bid_low=("bid_low", "min"), bid_close=("bid_close", "last"),
    ask_open=("ask_open", "first"), ask_high=("ask_high", "max"), ask_low=("ask_low", "min"), ask_close=("ask_close", "last"),
    spread_sum=("spread_weighted", "sum"),
    ticks=("spread_ticks", "sum")
).reset_index()
final["spread_price"] = final["spread_sum"] / final["ticks"]
if not np.all(np.diff(final["minute"].to_numpy()) > 0):
    raise SystemExit("Aggregated M1 timestamps are not strictly increasing")
out = Path("data/xauusd_ticks_m1.csv")
with out.open("w", newline="") as handle:
    writer = csv.writer(handle)
    writer.writerow(["timestamp", "open", "high", "low", "close", "volume", "spread_price", "bid_open", "bid_high", "bid_low", "bid_close", "ask_open", "ask_high", "ask_low", "ask_close"])
    for row in final.itertuples(index=False):
        writer.writerow([int(row.minute), row.open, row.high, row.low, row.close, int(row.ticks), row.spread_price, row.bid_open, row.bid_high, row.bid_low, row.bid_close, row.ask_open, row.ask_high, row.ask_low, row.ask_close])
print(json.dumps({
    "parquet_files": len(files), "ticks": total_ticks, "m1_bars": len(final),
    "first_utc": pd.to_datetime(int(final.minute.iloc[0]), unit="ms", utc=True).isoformat(),
    "last_utc": pd.to_datetime(int(final.minute.iloc[-1]), unit="ms", utc=True).isoformat(),
    "missing_minutes": int(np.maximum(0, np.diff(final.minute.to_numpy()) // 60000 - 1).sum()),
    "source": "CarlosSilva1/xauusd-ticks, CC BY 4.0; midpoint and separate bid/ask OHLC from observed ticks; mean tick spread"
}, indent=2))
