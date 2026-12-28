const finite = value => typeof value === "number" && Number.isFinite(value);

function validCandle(row) {
  return row && finite(row.timestamp) && row.timestamp > 0 &&
    row.timestamp % 60_000 === 0 &&
    ["open", "high", "low", "close"].every(key => finite(row[key])) &&
    row.high >= Math.max(row.open, row.close, row.low) &&
    row.low <= Math.min(row.open, row.close, row.high);
}

function indexCandlesByTimestamp(candles, side) {
  const indexed = new Map();
  let previousTimestamp = -Infinity;
  for (let index = 0; index < candles.length; index++) {
    const candle = candles[index];
    if (!validCandle(candle) || candle.timestamp <= previousTimestamp ||
        indexed.has(candle.timestamp)) {
      throw new Error("Invalid or non-chronological " + side + " candle at index " + index + ".");
    }
    indexed.set(candle.timestamp, candle);
    previousTimestamp = candle.timestamp;
  }
  return indexed;
}

export function buildDukascopyHistoricalRows(bidCandles, askCandles) {
  if (!Array.isArray(bidCandles) || !Array.isArray(askCandles) ||
      bidCandles.length === 0 || askCandles.length === 0) {
    throw new TypeError("Dukascopy Bid and Ask candles must both be non-empty arrays.");
  }

  // Dukascopy can omit an isolated minute on only one price side. Pair by the
  // actual UTC bar-open timestamp; never shift arrays by index or synthesize a quote.
  const bidByTime = indexCandlesByTimestamp(bidCandles, "Bid");
  const askByTime = indexCandlesByTimestamp(askCandles, "Ask");
  const rows = [];
  for (const [timestamp, bid] of bidByTime) {
    const ask = askByTime.get(timestamp);
    if (!ask) continue;
    if (ask.open < bid.open || ask.close < bid.close) {
      throw new Error("Crossed Bid/Ask candle at timestamp " + timestamp + ".");
    }
    const row = {
      ts: timestamp / 1000,
      o: bid.open, h: bid.high, l: bid.low, c: bid.close,
      ao: ask.open, ah: ask.high, al: ask.low, ac: ask.close
    };
    if (finite(bid.volume) && bid.volume >= 0) row.v = bid.volume;
    rows.push(row);
  }
  if (rows.length === 0) {
    throw new Error("No matching UTC timestamps between Dukascopy Bid and Ask candles.");
  }
  return rows;
}

function parseUtcDate(value, label) {
  if (typeof value !== "string" || !/^\\d{4}-\\d{2}-\\d{2}$/.test(value)) {
    throw new TypeError(label + " must use YYYY-MM-DD.");
  }
  const date = new Date(value + "T00:00:00.000Z");
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new TypeError(label + " is not a valid UTC calendar date.");
  }
  return date;
}

export function getUtcMonthRanges(fromDate, toDate) {
  const from = parseUtcDate(fromDate, "fromDate");
  const to = parseUtcDate(toDate, "toDate");
  if (from >= to) throw new RangeError("toDate must be later than fromDate.");

  const ranges = [];
  let cursor = from;
  while (cursor < to) {
    const nextMonth = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 1));
    const end = nextMonth < to ? nextMonth : to;
    ranges.push({
      from: cursor.toISOString().slice(0, 10),
      to: end.toISOString().slice(0, 10)
    });
    cursor = end;
  }
  return ranges;
}

export function validateDukascopyEvRows(rows) {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new TypeError("Historical month file is empty or not a JSON array.");
  }
  let previous = -Infinity;
  for (let index = 0; index < rows.length; index++) {
    const row = rows[index];
    const bid = { timestamp: row?.ts * 1000, open: row?.o, high: row?.h, low: row?.l, close: row?.c };
    const ask = { timestamp: row?.ts * 1000, open: row?.ao, high: row?.ah, low: row?.al, close: row?.ac };
    if (!validCandle(bid) || !validCandle(ask) ||
        !finite(row.ts) || row.ts <= previous ||
        ask.open < bid.open || ask.close < bid.close ||
        (row.v !== undefined && (!finite(row.v) || row.v < 0))) {
      throw new Error("Invalid historical Bid/Ask row at index " + index + ".");
    }
    previous = row.ts;
  }
  return { barCount: rows.length, firstTimestamp: rows[0].ts, lastTimestamp: rows.at(-1).ts };
}
