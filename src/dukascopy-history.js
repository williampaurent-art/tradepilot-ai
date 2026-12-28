const finite = value => typeof value === "number" && Number.isFinite(value);

function validCandle(row) {
  return row && finite(row.timestamp) && row.timestamp > 0 &&
    row.timestamp % 60_000 === 0 &&
    ["open", "high", "low", "close"].every(key => finite(row[key])) &&
    row.high >= Math.max(row.open, row.close, row.low) &&
    row.low <= Math.min(row.open, row.close, row.high);
}

export function buildDukascopyHistoricalRows(bidCandles, askCandles) {
  if (!Array.isArray(bidCandles) || !Array.isArray(askCandles) ||
      bidCandles.length === 0 || askCandles.length === 0) {
    throw new TypeError("Dukascopy Bid and Ask candles must both be non-empty arrays.");
  }
  if (bidCandles.length !== askCandles.length) {
    throw new Error(`Bid/Ask candle count mismatch: ${bidCandles.length} vs ${askCandles.length}.`);
  }

  const rows = [];
  let previousTimestamp = -Infinity;
  for (let index = 0; index < bidCandles.length; index++) {
    const bid = bidCandles[index];
    const ask = askCandles[index];
    if (!validCandle(bid) || !validCandle(ask) ||
        bid.timestamp !== ask.timestamp ||
        bid.timestamp <= previousTimestamp ||
        ask.open < bid.open || ask.close < bid.close) {
      throw new Error("Invalid, misaligned, crossed or non-chronological Bid/Ask candle at index " + index + ".");
    }
    const row = {
      ts: bid.timestamp / 1000,
      o: bid.open, h: bid.high, l: bid.low, c: bid.close,
      ao: ask.open, ah: ask.high, al: ask.low, ac: ask.close
    };
    if (finite(bid.volume) && bid.volume >= 0) row.v = bid.volume;
    rows.push(row);
    previousTimestamp = bid.timestamp;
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
