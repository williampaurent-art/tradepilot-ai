# TradePilot Multi-Agent Engine — Foundation

## Scope
This is an isolated, read-only orchestration foundation for the original TradePilot Worker. It is not connected to production routes, Telegram, the existing signal decision, Supabase, or order execution.

## Five agents
1. **Scanner** — validates required M1/M5/M15 snapshots and quote freshness.
2. **Analyst** — consumes existing upstream direction, score, alignment, and evidence. It does not recalculate indicators.
3. **Brain** — produces an explainable consensus score and refuses missing higher-timeframe alignment.
4. **Risk** — fails closed unless spread, entry trigger, and structural trade plan checks are explicitly true.
5. **Signal Engine** — may emit an informational BUY/SELL recommendation only when consensus and risk both approve.

## Safety
- The module contains no broker, MT5, HTTP, Telegram, or order-placement calls.
- All outputs hard-code `liveTrading: false` and `AUCUN ORDRE REEL`.
- Missing or stale data blocks the flow.
- It does not replace or change the current `analyzeSetup` or existing alert policy.

## Integration plan
1. Review the isolated module and its tests.
2. Adapt the snapshot mapping to the actual live analysis response.
3. Run in shadow mode alongside the existing engine and compare decisions without publishing additional alerts.
4. Only after a separate review, expose audit details in the cockpit. Keep the existing signal path as the source of truth until shadow results are validated.
