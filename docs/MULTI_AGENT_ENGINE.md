# TradePilot Multi-Agent Engine — Foundation

## Scope
This is an isolated, read-only orchestration foundation for the original TradePilot Worker. The existing signal engine remains the source of truth. The new evaluation is attached only as optional shadow diagnostics and is disabled by default.

## Five agents
1. **Scanner** — validates required M1/M5/M15 snapshots and quote freshness.
2. **Analyst** — consumes the existing direction, final alert level, score, alignment, and evidence. It does not recalculate indicators and refuses anything except an explicitly confirmed core setup.
3. **Brain** — produces an explainable consensus score and refuses missing or opposing higher-timeframe alignment.
4. **Risk** — fails closed unless spread, entry trigger, and structural trade plan checks are explicitly true.
5. **Signal Engine** — emits an informational recommendation only when consensus and risk both approve.

## Shadow mode
- Enable only with the Worker variable `MULTI_AGENT_SHADOW_ENABLED=true`.
- When disabled or absent, the new engine is not executed.
- When enabled, its result is attached as `multiAgentShadow` to the existing analysis result for inspection.
- Its output does not replace the original signal, change Telegram alert eligibility, or send an order.
- It uses the original engine's M1/M5/M15 data quality, quote freshness, spread-to-ATR ratio, entry trigger, structural plan, and higher-timeframe trend alignment.

## Safety
- The module contains no broker, MT5, HTTP, Telegram, or order-placement calls.
- All outputs hard-code `liveTrading: false` and `AUCUN ORDRE REEL`.
- Missing, stale, unconfirmed, or risk-incomplete data blocks the flow.
- No production behavior changes while shadow mode is disabled.

## Integration plan
1. Review the isolated module and its tests.
2. Enable shadow mode in a non-production/preview Worker and inspect its decisions.
3. Compare shadow decisions with the original signal engine over a representative sample.
4. Only after a separate review, expose audit details in the cockpit. Keep the existing signal path as the source of truth until shadow results are validated.
