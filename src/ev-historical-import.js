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


/**
 * Build a deterministic M1 decision clock and a no-look-ahead quote provider
 * from imported EV candles. Quotes are close-price proxies, not tick quotes.
 */
export function createEvHistoricalReplayClock(m1Bars = []) {
  if (!Array.isArray(m1Bars) || !m1Bars.length) {
    throw new TypeError("M1 historical bars are required.");
  }
  let previousClose = -Infinity;
  for (const bar of m1Bars) {
    if (!finite(bar?.openTime) || !finite(bar?.closeTime) ||
        bar.openTime >= bar.closeTime || bar.closeTime <= previousClose ||
        !finite(bar?.bid?.close) || !finite(bar?.ask?.close) ||
        bar.bid.close <= 0 || bar.ask.close < bar.bid.close) {
      throw new TypeError("M1 bars or bid/ask close quotes are invalid or non-chronological.");
    }
    previousClose = bar.closeTime;
  }
  const decisionTimes = m1Bars.map(bar => bar.closeTime);
  const getQuote = ({ decisionTime } = {}) => {
    if (!finite(decisionTime)) return null;
    let low = 0, high = m1Bars.length - 1, found = -1;
    while (low <= high) {
      const mid = Math.floor((low + high) / 2);
      if (m1Bars[mid].closeTime <= decisionTime) {
        found = mid;
        low = mid + 1;
      } else high = mid - 1;
    }
    if (found < 0) return null;
    const bar = m1Bars[found];
    return {
      timestamp: bar.closeTime,
      bid: bar.bid.close,
      ask: bar.ask.close,
      source: "M1_BAR_CLOSE_PROXY",
      quoteType: "HISTORICAL_CLOSE_PROXY"
    };
  };
  return {
    decisionTimes,
    getQuote,
    metadata: {
      decisionClock: "M1_BAR_CLOSE_UTC",
      quoteSource: "M1 bid/ask close proxy",
      limitation: "Not tick-level execution; intrabar spread changes and quote sequencing are unavailable.",
      liveTrading: false
    }
  };
}
