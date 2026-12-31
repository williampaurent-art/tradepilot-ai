#!/usr/bin/env python3
"""
TradePilot Predator research lab — MT5 M1 history exporter.

Exports completed M1 OHLC bars and the broker-reported per-bar spread.
Research utility only: no orders, no account modifications, no network calls
other than the local MetaTrader 5 terminal API.
"""
from __future__ import annotations

import argparse
import csv
import sys
from datetime import datetime, timezone
from pathlib import Path

try:
    import MetaTrader5 as mt5
except ImportError:
    print("ERROR: MetaTrader5 Python package is missing.")
    print("Install with: py -m pip install MetaTrader5")
    raise SystemExit(2)


def parse_utc(value: str) -> datetime:
    try:
        dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as exc:
        raise argparse.ArgumentTypeError(f"Invalid ISO date/time: {value}") from exc
    if dt.tzinfo is None:
        raise argparse.ArgumentTypeError("Date/time must include timezone, e.g. 2025-01-01T00:00:00Z")
    return dt.astimezone(timezone.utc)


def main() -> int:
    parser = argparse.ArgumentParser(description="Export completed MT5 M1 history to CSV for offline research.")
    parser.add_argument("--symbol", default="XAUUSD-STD", help="Exact symbol name shown in Market Watch.")
    parser.add_argument("--from", dest="start", required=True, type=parse_utc, help="UTC start, e.g. 2025-01-01T00:00:00Z")
    parser.add_argument("--to", dest="end", required=True, type=parse_utc, help="UTC end, e.g. 2026-01-01T00:00:00Z")
    parser.add_argument("--output", default="xauusd_m1_mt5.csv", help="Output CSV path.")
    parser.add_argument("--terminal", default=None, help="Optional terminal64.exe path.")
    args = parser.parse_args()

    if args.end <= args.start:
        parser.error("--to must be later than --from")

    init_kwargs = {"timeout": 60_000}
    if args.terminal:
        init_kwargs["path"] = args.terminal
    if not mt5.initialize(**init_kwargs):
        print(f"ERROR: MT5 initialize failed: {mt5.last_error()}")
        return 3

    try:
        info = mt5.symbol_info(args.symbol)
        if info is None:
            print(f"ERROR: Symbol not found: {args.symbol!r}. Check its exact Market Watch name.")
            return 4
        if not info.visible and not mt5.symbol_select(args.symbol, True):
            print(f"ERROR: Could not select symbol {args.symbol!r}: {mt5.last_error()}")
            return 5

        rates = mt5.copy_rates_range(args.symbol, mt5.TIMEFRAME_M1, args.start, args.end)
        if rates is None:
            print(f"ERROR: copy_rates_range failed: {mt5.last_error()}")
            return 6
        if len(rates) == 0:
            print("ERROR: MT5 returned no M1 bars for this date range.")
            return 7

        now_epoch = int(datetime.now(timezone.utc).timestamp())
        rows = []
        previous = None
        gaps = 0
        invalid = 0
        excluded_open = 0
        for rate in rates:
            stamp = int(rate["time"])
            # Never export a candle that may still be forming.
            if stamp + 60 > now_epoch:
                excluded_open += 1
                continue
            o, h, low, close = (float(rate[k]) for k in ("open", "high", "low", "close"))
            spread_points = int(rate["spread"])
            spread_price = spread_points * float(info.point)
            if not all(map(lambda x: x == x and abs(x) != float("inf"), (o, h, low, close, spread_price))):
                invalid += 1
                continue
            if h < max(o, close, low) or low > min(o, close, h) or spread_price < 0:
                invalid += 1
                continue
            if previous is not None and stamp - previous != 60:
                gaps += 1
            previous = stamp
            rows.append({
                "time": stamp,
                "time_utc": datetime.fromtimestamp(stamp, timezone.utc).isoformat(),
                "open": f"{o:.{info.digits}f}",
                "high": f"{h:.{info.digits}f}",
                "low": f"{low:.{info.digits}f}",
                "close": f"{close:.{info.digits}f}",
                "spread": f"{spread_price:.{info.digits}f}",
                "spread_points": spread_points,
                "tick_volume": int(rate["tick_volume"]),
                "real_volume": int(rate["real_volume"]),
            })

        if not rows:
            print("ERROR: No valid completed bars remain after validation.")
            return 8

        output = Path(args.output).expanduser().resolve()
        output.parent.mkdir(parents=True, exist_ok=True)
        fields = ["time", "time_utc", "open", "high", "low", "close",
                  "spread", "spread_points", "tick_volume", "real_volume"]
        with output.open("w", newline="", encoding="utf-8") as handle:
            writer = csv.DictWriter(handle, fieldnames=fields)
            writer.writeheader()
            writer.writerows(rows)

        print("TRADEPILOT — EXPORT HISTORIQUE MT5 M1")
        print("MODE RECHERCHE / LECTURE SEULE — AUCUN ORDRE")
        print(f"Symbole: {args.symbol}")
        print(f"Période UTC demandée: {args.start.isoformat()} -> {args.end.isoformat()}")
        print(f"Barres exportées: {len(rows)}")
        print(f"Barres ouvertes exclues: {excluded_open}")
        print(f"Barres invalides exclues: {invalid}")
        print(f"Ruptures de continuité détectées: {gaps}")
        print(f"Point: {info.point} | Digits: {info.digits}")
        print(f"Fichier: {output}")
        print("Note: le spread exporté est le champ spread historique fourni par MT5, converti en prix.")
        print("Contrôle: vérifiez le symbole, la période et les ruptures avant tout backtest.")
        return 0
    finally:
        mt5.shutdown()


if __name__ == "__main__":
    sys.exit(main())
