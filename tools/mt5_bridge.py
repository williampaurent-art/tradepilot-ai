"""
TradePilot MT5 bridge — read-only market data publisher.
Requirements: Python 3.10+ and MetaTrader5 package.
Set TRADEPILOT_MT5_BRIDGE_URL and TRADEPILOT_MT5_BRIDGE_SECRET as environment variables.
This script only reads prices/candles and sends HTTPS data. It never sends orders.
"""
import json
import os
import time
import urllib.request
import urllib.error
from datetime import datetime, timezone

import MetaTrader5 as mt5

URL = os.environ.get("TRADEPILOT_MT5_BRIDGE_URL", "").strip()
SECRET = os.environ.get("TRADEPILOT_MT5_BRIDGE_SECRET", "").strip()
TERMINAL = os.environ.get(
    "MT5_TERMINAL_PATH",
    r"C:\Program Files\MetaTrader 5\terminal64.exe"
)
SYMBOL = "XAUUSD-STD"
FRAMES = {
    "M1": mt5.TIMEFRAME_M1,
    "M5": mt5.TIMEFRAME_M5,
    "M15": mt5.TIMEFRAME_M15,
    "H1": mt5.TIMEFRAME_H1,
    "H4": mt5.TIMEFRAME_H4,
    "D1": mt5.TIMEFRAME_D1,
}

def publish(payload):
    body = json.dumps(payload, separators=(",", ":")).encode("utf-8")
    request = urllib.request.Request(
        URL,
        data=body,
        headers={
            "Content-Type": "application/json",
            "Authorization": "Bearer " + SECRET,
            "User-Agent": "TradePilot-MT5-Bridge/1.0",
        },
        method="POST",
    )
    with urllib.request.urlopen(request, timeout=12) as response:
        return response.status, response.read().decode("utf-8", errors="replace")

def main():
    if not URL.startswith("https://"):
        raise SystemExit("Configure TRADEPILOT_MT5_BRIDGE_URL avec une URL HTTPS.")
    if len(SECRET) < 32:
        raise SystemExit("TRADEPILOT_MT5_BRIDGE_SECRET doit contenir au moins 32 caractères.")
    if not mt5.initialize(path=TERMINAL, timeout=60000):
        raise SystemExit("Connexion MT5 impossible: " + repr(mt5.last_error()))
    if not mt5.symbol_select(SYMBOL, True):
        mt5.shutdown()
        raise SystemExit("Symbole indisponible: " + SYMBOL)

    print("TradePilot MT5 Bridge démarré — LECTURE SEULE.")
    print("Symbole:", SYMBOL)
    last_candle_push = 0.0
    try:
        while True:
            tick = mt5.symbol_info_tick(SYMBOL)
            if tick is None or tick.bid <= 0 or tick.ask < tick.bid:
                print("Tick MT5 indisponible:", mt5.last_error())
                time.sleep(2)
                continue
            if not getattr(tick, "time_msc", 0):
                print("Tick sans horodatage milliseconde — envoi bloqué.")
                time.sleep(2)
                continue

            payload = {
                "symbol": SYMBOL,
                "bid": float(tick.bid),
                "ask": float(tick.ask),
                "timestamp": int(tick.time_msc),
            }
            now = time.monotonic()
            if now - last_candle_push >= 10:
                candles = {}
                valid = True
                for name, timeframe in FRAMES.items():
                    rates = mt5.copy_rates_from_pos(SYMBOL, timeframe, 1, 250)
                    if rates is None or len(rates) < 55:
                        print("Historique insuffisant", name, mt5.last_error())
                        valid = False
                        break
                    rows = []
                    for row in rates:
                        rows.append({
                            "time": int(row["time"]),
                            "open": float(row["open"]),
                            "high": float(row["high"]),
                            "low": float(row["low"]),
                            "close": float(row["close"]),
                        })
                    candles[name] = rows
                if not valid:
                    time.sleep(3)
                    continue
                payload["candles"] = candles
                last_candle_push = now

            try:
                status, response = publish(payload)
                print(
                    datetime.now().strftime("%H:%M:%S"),
                    "HTTP", status,
                    "Bid", tick.bid, "Ask", tick.ask,
                    "Spread", round(tick.ask - tick.bid, 3),
                    "— données transmises"
                )
            except (urllib.error.URLError, TimeoutError, OSError) as exc:
                print("Transmission impossible:", exc)
            time.sleep(2)
    except KeyboardInterrupt:
        print("Arrêt demandé.")
    finally:
        mt5.shutdown()

if __name__ == "__main__":
    main()
