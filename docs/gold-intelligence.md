# Gold News Intelligence

## Runtime
- `GET /gold-intelligence` returns the XAUUSD news watch and economic-calendar context.
- `/api/oracle/market?symbol=XAUUSD` and the dashboard payload include `goldNewsIntelligence`.
- News cache: 10 minutes in Worker KV. Calendar cache: 15 minutes.
- The three-minute Worker cron refreshes the same dashboard pipeline; the cache avoids polling GDELT on every cron execution.

## News sources
- GDELT DOC 2.0 searches a rolling 24-hour window for gold, XAUUSD, Federal Reserve, rates, US yields, dollar, inflation and geopolitical terms. It is keyless and global.
- Headlines are deduplicated and ranked by thematic relevance. A relevance score is not a probability, sentiment guarantee or directional signal.
- Cloudflare Workers AI may produce a short synthesis from retrieved headlines and metadata. The prompt forbids invented facts and buy/sell directions. The original article links remain the evidence.
- X API v2 recent search is optional through the Worker secret `X_BEARER_TOKEN`. It is not configured by default. X requires an approved developer app and bearer token; post reads may incur usage charges. Never silently enable it.

## Calendar fallback
- Finance Calendar remains the preferred complete source when its API is usable.
- If no key is configured or Finance Calendar returns HTTP 402, the Worker falls back to a composite of official U.S. schedules: BLS ICS, BEA current/next-year release tables, and the Federal Reserve FOMC meeting calendar.
- The composite fallback is explicitly marked `COMPOSITE_OFFICIAL_US_RELEASES` when at least two official sources yield events, otherwise `PARTIAL_OFFICIAL_US_RELEASES`. It remains partial: it does not cover every U.S. agency, international central banks or all countries, and it does not provide consensus or actual values.
- BEA release times are read from its published schedule and converted from Eastern Time to UTC. FOMC meeting dates come from the Fed; the conventional 14:00 ET decision time is explicitly labelled estimated, not publisher-confirmed.
- The fallback is advisory and does not claim that a quiet BLS calendar means all macro risk is clear. A stale or unavailable feed remains unverified.
- No Forex Factory calendar data is redistributed.

## Safety
- News intelligence never emits a trade direction or entry signal.
- Calendar events are contextual risk flags only.
- No broker order execution is implemented. `liveTrading` remains false.
