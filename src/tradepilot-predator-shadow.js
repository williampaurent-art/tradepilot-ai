const finite = Number.isFinite;
const validBar = (bar) => bar && [bar.ts, bar.o, bar.h, bar.l, bar.c].every(finite) &&
  Number.isInteger(bar.ts) && bar.h >= Math.max(bar.o, bar.c, bar.l) &&
  bar.l <= Math.min(bar.o, bar.c, bar.h);

const fail = (reason) => Object.freeze({ ok: false, reason });

/**
 * Create a frozen, append-only observation from a completed M1 signal candle
 * and its immediately following M1 execution candle. Research only.
 */
export function createPredatorShadowObservation({
  signal, signalBar, nextBar, spread = 0.22, strategyVersion = "absorption-v1",
  tpDistance = 5, slDistance = 5, maxHoldBars = 240
} = {}) {
  if (!signal || !["BUY", "SELL"].includes(signal.action) || signal.status !== "SHADOW_ONLY") {
    return fail("signal_not_shadow_direction");
  }
  if (!validBar(signalBar) || !validBar(nextBar)) return fail("invalid_execution_bars");
  if (signalBar.ts % 300 !== 240) return fail("signal_bar_not_closed_m5_boundary");
  if (nextBar.ts !== signalBar.ts + 60) return fail("next_bar_not_contiguous");
  if (![spread, tpDistance, slDistance].every(finite) || spread < 0 ||
      tpDistance <= 0 || slDistance <= 0 ||
      !Number.isInteger(maxHoldBars) || maxHoldBars < 1) {
    return fail("invalid_execution_configuration");
  }

  const direction = signal.action;
  // Synthetic OHLC is Bid: BUY enters at Ask; SELL enters at Bid.
  const entry = direction === "BUY" ? nextBar.o + spread : nextBar.o;
  const sign = direction === "BUY" ? 1 : -1;
  const id = `XAUUSD:${strategyVersion}:${direction}:${signalBar.ts}`;
  return Object.freeze({
    ok: true,
    observation: Object.freeze({
      id, instrument: "XAUUSD", strategyVersion, action: direction,
      signalTs: signalBar.ts, entryTs: nextBar.ts, entryPrice: entry,
      spreadAssumption: spread, tpPrice: entry + sign * tpDistance,
      slPrice: entry - sign * slDistance, tpDistance, slDistance, maxHoldBars,
      status: "OPEN", exitTs: null, exitPrice: null, outcome: null,
      barsObserved: 0
    })
  });
}

/**
 * Resolve an OPEN observation using chronological Bid OHLC bars.
 * The first bar must be the entry bar. If TP and SL occur in one candle,
 * SL is conservatively counted first. Incomplete horizons remain OPEN.
 */
export function resolvePredatorShadowObservation(observation, bars = []) {
  if (!observation || observation.status !== "OPEN" || !Array.isArray(bars) || !bars.length) {
    return fail("invalid_open_observation_or_bars");
  }
  if (bars[0].ts !== observation.entryTs) return fail("entry_bar_missing");
  let previous = null;
  let observed = 0;

  for (const bar of bars) {
    if (!validBar(bar)) return fail("invalid_future_bar");
    if (previous && bar.ts !== previous.ts + 60) {
      return Object.freeze({
        ok: true, observation: Object.freeze({
          ...observation, status: "GAP", outcome: "GAP",
          exitTs: previous.ts, exitPrice: previous.c,
          barsObserved: observed
        })
      });
    }
    observed += 1;
    const isBuy = observation.action === "BUY";
    const hitTp = isBuy ? bar.h >= observation.tpPrice : bar.l <= observation.tpPrice;
    const hitSl = isBuy ? bar.l <= observation.slPrice : bar.h >= observation.slPrice;
    if (hitSl) return Object.freeze({ ok: true, observation: Object.freeze({
      ...observation, status: "CLOSED", outcome: "SL",
      exitTs: bar.ts, exitPrice: observation.slPrice, barsObserved: observed
    })});
    if (hitTp) return Object.freeze({ ok: true, observation: Object.freeze({
      ...observation, status: "CLOSED", outcome: "TP",
      exitTs: bar.ts, exitPrice: observation.tpPrice, barsObserved: observed
    })});
    if (observed >= observation.maxHoldBars) {
      return Object.freeze({ ok: true, observation: Object.freeze({
        ...observation, status: "CLOSED", outcome: "TIMEOUT",
        exitTs: bar.ts, exitPrice: bar.c, barsObserved: observed
      })});
    }
    previous = bar;
  }

  return Object.freeze({ ok: true, observation: Object.freeze({
    ...observation, barsObserved: observed
  })});
}

/** Merge JSONL-style records without duplicating deterministic observation IDs. */
export function appendPredatorShadowObservation(records = [], observation) {
  if (!Array.isArray(records) || !observation || typeof observation.id !== "string") {
    return fail("invalid_append_arguments");
  }
  const existing = records.find((item) => item?.id === observation.id);
  if (existing) {
    if (JSON.stringify(existing) !== JSON.stringify(observation)) {
      return fail("observation_id_conflict");
    }
    return Object.freeze({ ok: true, records: Object.freeze([...records]), inserted: false });
  }
  return Object.freeze({
    ok: true, records: Object.freeze([...records, Object.freeze({ ...observation })]),
    inserted: true
  });
}
