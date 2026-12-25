# TradePilot — Ultima Markets MT5 Standard price feed

## Scope and safety
This integration reads market data only. It never submits, modifies or closes orders. The MT5 terminal remains the source of truth for the user's own broker Bid/Ask and OHLC history. The Worker does not ask for or store the user's MT5 password.

## Broker instrument
The official UM Standard STP product guide lists XAUUSD with two decimal digits and a 100 oz contract size. The exact live symbol must still be confirmed in the user's own MT5 Market Watch because server/entity configurations can differ. The EA accepts XAUUSD symbols with a broker suffix.

## Data path
1. The MT5 Expert Advisor reads the current XAUUSD tick and closed M1, M5, M15, H1, H4 and D1 bars.
2. It posts the snapshot over HTTPS to `/api/mt5/ingest`, authenticated by `X-TradePilot-Bridge-Key`.
3. Cloudflare Worker validates the key, symbol, quote, timestamp and OHLC ranges, then stores the latest quote and candle series in the existing TP_STATE KV namespace.
4. TradePilot's quote and candle readers use Ultima MT5 whenever the Cloudflare secret `MT5_BRIDGE_SECRET` is configured. If the bridge is not running or the quote is stale, analysis fails closed; it does not silently substitute another broker's quote.
5. The diagnostic endpoint is `GET /api/mt5/market?timeframe=M1`.

## Setup
1. In Cloudflare Dashboard, open Workers & Pages → `tradepilot-ai` → Settings → Variables and Secrets. Add `MT5_BRIDGE_SECRET` as a Secret, with at least 32 random characters. Never commit this value to Git.
2. In MT5 desktop, open MetaEditor, open `mt5/TradePilot_Ultima_MT5_Bridge.mq5`, compile it, and attach the resulting EA to the broker's XAUUSD chart.
3. In MT5 → Tools → Options → Expert Advisors, enable WebRequest for `https://tradepilot-ai.williampaurent.workers.dev`.
4. In the EA inputs, set `BridgeSecret` to the exact same secret configured in Cloudflare. Keep `IngestUrl` at the deployed Worker endpoint.
5. Keep MT5 desktop or a VPS running and connected to the Ultima Markets Standard account. The mobile app alone cannot host this EA.
6. Verify `GET /api/mt5/market?timeframe=M1` returns `connected: true`, fresh Bid/Ask and candle data before enabling any analysis using this source.

## Fixed Gold strategy
The XAUUSD strategy's TP and SL remain exactly 5.00 USD of quoted price movement from the executable entry side (BUY at Ask, SELL at Bid). The spread is read from live Ask minus Bid. It is not a $5 account P&L target. No 98% win rate is claimed; statistical qualification remains a separate evidence gate.

## Operational notes
- Quote freshness gate: the Worker rejects a quote older than the configured live quote threshold (15 seconds).
- The EA transmits 100 closed bars per timeframe by default; the Worker stores up to 300 received bars.
- If the market is closed or MT5 has stopped receiving ticks, the quote becomes stale and live-entry analysis is blocked.
- Server time is preserved for diagnostics; candle and tick timestamps are Unix milliseconds.
