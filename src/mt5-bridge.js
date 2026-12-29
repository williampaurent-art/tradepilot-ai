const QUOTE_KEY = "quote";
const CANDLE_PREFIX = "candle:";
const MAX_BRIDGE_AGE_MS = 30_000;
const TIMEFRAMES = {
  M1: 60_000, M5: 300_000, M15: 900_000,
  M30: 1_800_000, H1: 3_600_000, H4: 14_400_000, D1: 86_400_000
};

function requireDb(env) {
  if (!env?.DB || typeof env.DB.prepare !== "function") {
    throw new Error("Stockage D1 MT5 indisponible.");
  }
  return env.DB;
}

async function writeState(db, key, value, now) {
  await db.prepare(
    "INSERT INTO mt5_bridge_state (state_key, payload_json, updated_at_ms) VALUES (?, ?, ?) " +
    "ON CONFLICT(state_key) DO UPDATE SET payload_json = excluded.payload_json, updated_at_ms = excluded.updated_at_ms"
  ).bind(key, JSON.stringify(value), now).run();
}

async function readState(db, key) {
  const row = await db.prepare(
    "SELECT payload_json FROM mt5_bridge_state WHERE state_key = ?"
  ).bind(key).first();
  return row?.payload_json ? JSON.parse(row.payload_json) : null;
}

export function validateMt5Quote(payload, now = Date.now()) {
  if (!payload || payload.symbol !== "XAUUSD-STD") throw new Error("Symbole MT5 invalide.");
  const bid = Number(payload.bid), ask = Number(payload.ask);
  const timestamp = Number(payload.timestamp);
  const sourceTimestamp = Number(payload.sourceTimestamp);
  const sourceOffsetMs = Number(payload.sourceOffsetMs);
  if (!Number.isFinite(bid) || !Number.isFinite(ask) || bid <= 0 || ask < bid) {
    throw new Error("Bid/Ask MT5 invalides.");
  }
  if (!Number.isFinite(timestamp) || timestamp <= 0 || timestamp > now + 5_000 || now - timestamp > 15_000) {
    throw new Error("Réception MT5 absente, future ou trop ancienne (15 s maximum).");
  }
  if (!Number.isFinite(sourceTimestamp) || sourceTimestamp <= 0 || !Number.isFinite(sourceOffsetMs) ||
      Math.abs((sourceTimestamp - timestamp) - sourceOffsetMs) > 2_000) {
    throw new Error("Horodatage source MT5 incohérent.");
  }
  return {
    symbol: "XAUUSD", brokerSymbol: "XAUUSD-STD",
    bid, ask, mid: (bid + ask) / 2, spread: Number((ask - bid).toFixed(2)),
    timestamp: new Date(timestamp).toISOString(), timestampMs: timestamp,
    sourceTimestampMs: sourceTimestamp, sourceOffsetMs, receivedAt: now, source: "MT5"
  };
}

export function validateMt5Candles(payload, now = Date.now()) {
  if (!payload || typeof payload !== "object" || !payload.candles || typeof payload.candles !== "object") {
    throw new Error("Historique MT5 manquant.");
  }
  const output = {};
  for (const [timeframe] of Object.entries(TIMEFRAMES)) {
    const rows = payload.candles[timeframe];
    if (!Array.isArray(rows)) {
      if (["M1", "M5", "M15", "H1", "H4", "D1"].includes(timeframe)) {
        throw new Error("Bougies MT5 manquantes : " + timeframe);
      }
      continue;
    }
    if (rows.length < 55 || rows.length > 300) throw new Error("Nombre de bougies MT5 invalide : " + timeframe);
    const bars = rows.map(row => {
      const rawTime = Number(row.time);
      const time = rawTime < 1e12 ? rawTime * 1000 : rawTime;
      const open = Number(row.open), high = Number(row.high);
      const low = Number(row.low), close = Number(row.close);
      if (![time, open, high, low, close].every(Number.isFinite) ||
          time <= 0 || time > now + 5_000 || high < Math.max(open, close, low) ||
          low > Math.min(open, close, high)) {
        throw new Error("Bougie MT5 invalide : " + timeframe);
      }
      return { time, open, high, low, close };
    }).sort((a, b) => a.time - b.time);
    for (let i = 1; i < bars.length; i++) {
      if (bars[i].time <= bars[i - 1].time) throw new Error("Historique MT5 désordonné ou dupliqué : " + timeframe);
    }
    output[timeframe] = bars;
  }
  for (const required of ["M1", "M5", "M15", "H1", "H4", "D1"]) {
    if (!output[required]) throw new Error("Unité de temps MT5 obligatoire absente : " + required);
  }
  return output;
}

export async function storeMt5BridgePayload(env, payload, now = Date.now()) {
  const db = requireDb(env);
  const quote = validateMt5Quote(payload, now);
  const candles = payload.candles && typeof payload.candles === "object"
    ? validateMt5Candles(payload, now) : {};
  const writes = [
    writeState(db, QUOTE_KEY, quote, now),
    ...Object.entries(candles).map(([timeframe, bars]) =>
      writeState(db, CANDLE_PREFIX + timeframe, { receivedAt: now, timeframe, bars }, now)
    )
  ];
  await Promise.all(writes);
  return {
    quote, timeframes: Object.keys(candles),
    candleCounts: Object.fromEntries(Object.entries(candles).map(([tf, bars]) => [tf, bars.length]))
  };
}

export async function readMt5Quote(env, now = Date.now()) {
  const quote = await readState(requireDb(env), QUOTE_KEY);
  if (!quote) throw new Error("Aucune cotation MT5 reçue.");
  const ageMs = now - Number(quote.timestampMs);
  if (!Number.isFinite(ageMs) || ageMs < -5_000 || ageMs > 15_000) {
    throw new Error("Cotation MT5 périmée : aucun signal autorisé.");
  }
  return {
    bid: quote.bid, ask: quote.ask, mid: quote.mid,
    spread: Number((quote.ask - quote.bid).toFixed(2)),
    reportedSpread: null, spreadSource: "MT5_ASK_MINUS_BID",
    timestamp: quote.timestamp, quoteAgeSeconds: Math.max(0, Number((ageMs / 1000).toFixed(1))),
    marketState: "open", source: "MT5"
  };
}

export async function readMt5Candles(env, timeframe, limit = 200, now = Date.now()) {
  if (!TIMEFRAMES[timeframe]) throw new Error("Unité de temps MT5 non prise en charge : " + timeframe);
  const saved = await readState(requireDb(env), CANDLE_PREFIX + timeframe);
  if (!saved) throw new Error("Aucune bougie MT5 reçue pour " + timeframe + ".");
  const age = now - Number(saved.receivedAt);
  if (!Number.isFinite(age) || age < -5_000 || age > MAX_BRIDGE_AGE_MS) {
    throw new Error("Flux de bougies MT5 interrompu pour " + timeframe + ".");
  }
  if (!Array.isArray(saved.bars) || saved.bars.length < 55) {
    throw new Error("Historique MT5 insuffisant pour " + timeframe + ".");
  }
  const bars = saved.bars.slice(-Math.min(limit, 300));
  bars.sourceIntegrity = { source: "MT5", receivedAt: saved.receivedAt };
  return bars;
}

export async function mt5BridgeStatus(env, now = Date.now()) {
  try {
    const quote = await readMt5Quote(env, now);
    const timeframes = ["M1", "M5", "M15", "H1", "H4", "D1"];
    const candleSets = await Promise.all(timeframes.map(tf => readMt5Candles(env, tf, 55, now)));
    return {
      connected: true, source: "MT5", symbol: "XAUUSD-STD",
      bid: quote.bid, ask: quote.ask, spread: quote.spread,
      quoteAgeSeconds: quote.quoteAgeSeconds, candleAgeSeconds: 0,
      candleCounts: Object.fromEntries(timeframes.map((tf, i) => [tf, candleSets[i].length])),
      receivedAt: quote.timestamp, error: null, execution: "AUCUN ORDRE REEL"
    };
  } catch (error) {
    return { connected: false, source: "MT5", error: error.message, execution: "AUCUN ORDRE REEL" };
  }
}
