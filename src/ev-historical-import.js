/**
 * Offline importer for EV Trading Labs historical OHLC JSON exports.
 *
 * The catalogue documents UTC bar-open timestamps in Unix seconds and
 * bid/ask OHLC fields: ts,o,h,l,c,ao,ah,al,ac,v.
 * This module performs validation only; it never fetches or trades.
 */
const TIMEFRAME_SECONDS = Object.freeze({
  M1: 60, M5: 300, M15: 900, H1: 3600, H4: 14400, D1: 86400
});
const finite = value => typeof value === "number" && Number.isFinite(value);

function validOhlc(row, prefix = "") {
  const values = {
    open: row[prefix + "o"], high: row[prefix + "h"],
    low: row[prefix + "l"], close: row[prefix + "c"]
  };
  return Object.values(values).every(finite) &&
    values.high >= Math.max(values.open, values.close, values.low) &&
    values.low <= Math.min(values.open, values.close, values.high);
}

/**
 * @param {string|Array<object>} input Parsed JSON text or decoded JSON array.
 * @param {{timeframe:string, instrument?:string}} options
 * @returns {{status:string,instrument:string,timeframe:string,bars:Array<object>,errors:Array<string>,metadata:object}}
 */
export function parseEvHistoricalCandles(input, {
  timeframe = "M1", instrument = "XAUUSD"
} = {}) {
  const errors = [];
  const duration = TIMEFRAME_SECONDS[timeframe];
  const symbol = String(instrument).toUpperCase().replace("/", "");
  if (!duration) errors.push("Timeframe non pris en charge.");
  if (!["XAUUSD", "BTCUSD", "XAGUSD"].includes(symbol)) errors.push("Instrument non pris en charge.");
  let rows = input;
  if (typeof input === "string") {
    try { rows = JSON.parse(input); }
    catch { errors.push("JSON historique illisible."); }
  }
  if (!Array.isArray(rows) || rows.length === 0) errors.push("Historique vide ou format JSON invalide.");
  if (errors.length) return { status: "INVALID_INPUT", instrument: symbol, timeframe, bars: [], errors };

  const bars = [];
  let previousTs = -Infinity;
  for (let index = 0; index < rows.length; index++) {
    const row = rows[index];
    if (!row || !finite(row.ts) || row.ts <= 0 || !Number.isInteger(row.ts) ||
        row.ts <= previousTs || !validOhlc(row) || !validOhlc(row, "a")) {
      errors.push("Bougie bid/ask invalide ou non chronologique à l'index " + index + ".");
      break;
    }
    if (row.v !== undefined && (!finite(row.v) || row.v < 0)) {
      errors.push("Volume invalide à l'index " + index + ".");
      break;
    }
    const openTime = row.ts * 1000;
    bars.push({
      openTime,
      closeTime: openTime + duration * 1000,
      open: (row.o + row.ao) / 2,
      high: (row.h + row.ah) / 2,
      low: (row.l + row.al) / 2,
      close: (row.c + row.ac) / 2,
      bid: { open: row.o, high: row.h, low: row.l, close: row.c },
      ask: { open: row.ao, high: row.ah, low: row.al, close: row.ac },
      volume: row.v ?? null
    });
    previousTs = row.ts;
  }
  if (errors.length) return { status: "INVALID_INPUT", instrument: symbol, timeframe, bars: [], errors };
  return {
    status: "OK", instrument: symbol, timeframe, bars, errors: [],
    metadata: {
      source: "EV Trading Labs historical OHLC",
      timestampUnit: "UNIX_SECONDS",
      timestampBasis: "BAR_OPEN_UTC",
      analysisPriceBasis: "MID",
      executionPriceBasis: "BID_FOR_BUY_EXIT_ASK_FOR_SELL",
      attributionRequired: true,
      liveTrading: false
    }
  };
}
