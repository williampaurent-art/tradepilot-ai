/**
 * Historical OHLCV CSV ingestion helpers for research backtests.
 * Accepts Unix seconds/milliseconds or ISO UTC timestamps. No silent sorting,
 * deduplication, forward filling, or interpolation is performed.
 */
const REQUIRED = ["open", "high", "low", "close"];
const finite = Number.isFinite;

function parseTimestamp(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return NaN;
  if (/^\d+(\.\d+)?$/.test(raw)) {
    const number = Number(raw);
    return number < 1e12 ? number * 1000 : number;
  }
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : NaN;
}

export function parseOHLCVCSV(csv) {
  if (typeof csv !== "string" || !csv.trim()) throw new Error("CSV historique vide.");
  const lines = csv.replace(/^\uFEFF/, "").trim().split(/\r?\n/);
  const headers = lines[0].split(",").map(x => x.trim().toLowerCase());
  const timeKey = ["timestamp", "datetime_utc", "datetime", "time", "date"].find(k => headers.includes(k));
  if (!timeKey || REQUIRED.some(k => !headers.includes(k))) {
    throw new Error("Colonnes requises : timestamp/datetime_utc, open, high, low, close.");
  }
  const column = Object.fromEntries(headers.map((h, i) => [h, i]));
  const candles = [];
  let previousTimestamp = -Infinity;
  let missingMinutes = 0;
  let invalidRows = 0;

  for (let line = 1; line < lines.length; line++) {
    if (!lines[line].trim()) continue;
    const cells = lines[line].split(",");
    const timestamp = parseTimestamp(cells[column[timeKey]]);
    if (!Number.isFinite(timestamp)) {
      throw new Error(`Horodatage invalide à la ligne ${line + 1}.`);
    }
    if (timestamp % 60000 !== 0) {
      throw new Error(`Horodatage non aligné sur une minute à la ligne ${line + 1}.`);
    }

    // Validate chronology independently of OHLC validity. A malformed price
    // row must never hide a duplicate or an out-of-order timestamp.
    if (timestamp <= previousTimestamp) {
      throw new Error(`Données non chronologiques ou doublon à la ligne ${line + 1}.`);
    }
    if (previousTimestamp > -Infinity) {
      const delta = timestamp - previousTimestamp;
      if (delta % 60000 !== 0) {
        throw new Error(`Pas temporel non multiple d'une minute à la ligne ${line + 1}.`);
      }
      missingMinutes += Math.max(0, delta / 60000 - 1);
    }
    previousTimestamp = timestamp;

    const candle = {
      timestamp,
      open: Number(cells[column.open]),
      high: Number(cells[column.high]),
      low: Number(cells[column.low]),
      close: Number(cells[column.close]),
      volume: column.volume === undefined ? null : Number(cells[column.volume])
    };
    const bidAskKeys = ["bid_open", "bid_high", "bid_low", "bid_close", "ask_open", "ask_high", "ask_low", "ask_close"];
    const hasAnyBidAsk = bidAskKeys.some(key => column[key] !== undefined);
    const hasAllBidAsk = bidAskKeys.every(key => column[key] !== undefined);
    if (hasAnyBidAsk && !hasAllBidAsk) throw new Error("Les huit colonnes bid/ask OHLC sont requises ensemble.");
    if (hasAllBidAsk) {
      for (const key of bidAskKeys) candle[key] = Number(cells[column[key]]);
    }
    if (!REQUIRED.every(k => finite(candle[k])) ||
        candle.high < Math.max(candle.open, candle.close) ||
        candle.low > Math.min(candle.open, candle.close) || candle.high < candle.low ||
        (hasAllBidAsk && (!bidAskKeys.every(key => finite(candle[key])) ||
          candle.bid_high < Math.max(candle.bid_open, candle.bid_close) ||
          candle.bid_low > Math.min(candle.bid_open, candle.bid_close) || candle.bid_high < candle.bid_low ||
          candle.ask_high < Math.max(candle.ask_open, candle.ask_close) ||
          candle.ask_low > Math.min(candle.ask_open, candle.ask_close) || candle.ask_high < candle.ask_low)) ||
        (candle.volume !== null && !finite(candle.volume))) {
      invalidRows++;
      continue;
    }
    candles.push(candle);
  }

  if (candles.length < 3) throw new Error("Moins de trois bougies valides dans le CSV.");
  return {
    candles,
    quality: {
      rowsRead: lines.length - 1,
      validRows: candles.length,
      invalidRows,
      missingMinutes,
      noTradeMinutes: missingMinutes,
      firstTimestamp: candles[0].timestamp,
      lastTimestamp: candles[candles.length - 1].timestamp,
      hasVolume: column.volume !== undefined,
      hasBidAskOHLC: ["bid_open", "bid_high", "bid_low", "bid_close", "ask_open", "ask_high", "ask_low", "ask_close"].every(key => column[key] !== undefined)
    }
  };
}

/**
 * Aggregates only complete, UTC-aligned buckets. Any missing minute invalidates
 * that bucket; no synthetic candle is ever fabricated.
 */
export function resampleOHLCV(candles, minutes) {
  if (!Array.isArray(candles) || ![5, 15].includes(minutes)) {
    throw new Error("Fournissez des bougies et une période M5 ou M15.");
  }
  const duration = minutes * 60000;
  const buckets = new Map();
  for (const candle of candles) {
    const bucket = Math.floor(candle.timestamp / duration) * duration;
    if (!buckets.has(bucket)) buckets.set(bucket, []);
    buckets.get(bucket).push(candle);
  }
  const output = [];
  for (const [timestamp, rows] of buckets) {
    if (rows.length !== minutes) continue;
    let complete = true;
    for (let i = 0; i < rows.length; i++) {
      if (rows[i].timestamp !== timestamp + i * 60000) { complete = false; break; }
    }
    if (!complete) continue;
    output.push({
      timestamp,
      open: rows[0].open,
      high: Math.max(...rows.map(x => x.high)),
      low: Math.min(...rows.map(x => x.low)),
      close: rows[rows.length - 1].close,
      volume: rows.every(x => x.volume !== null) ? rows.reduce((sum, x) => sum + x.volume, 0) : null
    });
  }
  return output;
}




/**
 * Parses AlgoSpecial OHLC JSON. Provider timestamps are broker-server wall
 * time, not UTC; callers must supply the verified UTC offset for this slice.
 * Never infer a timezone or silently apply the device/runtime local timezone.
 */
export function parseAlgoSpecialOHLCJSON(payload, options = {}) {
  const offset = options.serverTimeOffsetMinutes;
  if (!Number.isInteger(offset) || Math.abs(offset) > 14 * 60) {
    throw new Error("Fuseau AlgoSpecial non vérifié : fournissez serverTimeOffsetMinutes.");
  }
  const rows = Array.isArray(payload) ? payload : payload?.data;
  if (!Array.isArray(rows) || rows.length < 3) {
    throw new Error("Réponse AlgoSpecial invalide ou insuffisante.");
  }
  const candles = [];
  let previousTimestamp = -Infinity;
  let missingMinutes = 0;
  let invalidRows = 0;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const raw = String(row?.Timestamp ?? row?.timestamp ?? "");
    const match = /^(\d{4})[.-](\d{2})[.-](\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/.exec(raw);
    if (!match) throw new Error(`Horodatage AlgoSpecial invalide à la ligne ${i + 1}.`);
    const [, y, mo, d, h, mi, sec] = match;
    const wallTime = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(sec));
    const check = new Date(wallTime);
    if (check.getUTCFullYear() !== Number(y) || check.getUTCMonth() !== Number(mo) - 1 ||
        check.getUTCDate() !== Number(d) || check.getUTCHours() !== Number(h) ||
        check.getUTCMinutes() !== Number(mi) || Number(sec) !== 0) {
      throw new Error(`Date AlgoSpecial invalide ou non alignée à la minute à la ligne ${i + 1}.`);
    }
    const timestamp = wallTime - offset * 60000;
    if (timestamp <= previousTimestamp) {
      throw new Error(`Données AlgoSpecial non chronologiques ou doublon à la ligne ${i + 1}.`);
    }
    if (previousTimestamp > -Infinity) {
      const delta = timestamp - previousTimestamp;
      if (delta % 60000 !== 0) throw new Error("Pas temporel AlgoSpecial non multiple d'une minute.");
      missingMinutes += Math.max(0, delta / 60000 - 1);
    }
    previousTimestamp = timestamp;
    const open = Number(row.Open ?? row.open);
    const high = Number(row.High ?? row.high);
    const low = Number(row.Low ?? row.low);
    const close = Number(row.Close ?? row.close);
    const tickVolume = Number(row.TickVolume ?? row.tick_volume ?? 0);
    const spreadPoints = Number(row.Spread ?? row.spread ?? 0);
    if (![open, high, low, close, tickVolume, spreadPoints].every(finite) ||
        high < Math.max(open, close) || low > Math.min(open, close) ||
        high < low || tickVolume < 0 || spreadPoints < 0) {
      invalidRows++;
      continue;
    }
    candles.push({ timestamp, open, high, low, close, volume: tickVolume, spreadPoints,
      serverTimestamp: raw });
  }
  if (candles.length < 3) throw new Error("Moins de trois bougies AlgoSpecial valides.");
  return {
    candles,
    quality: {
      rowsRead: rows.length, validRows: candles.length, invalidRows,
      missingMinutes, firstTimestamp: candles[0].timestamp,
      lastTimestamp: candles[candles.length - 1].timestamp,
      hasVolume: candles.some(x => x.volume > 0),
      zeroVolumeRows: candles.filter(x => x.volume === 0).length,
      hasSpread: candles.some(x => x.spreadPoints > 0),
      spreadUniqueValues: new Set(candles.map(x => x.spreadPoints)).size,
      spreadConstant: new Set(candles.map(x => x.spreadPoints)).size === 1,
      serverTimeOffsetMinutes: offset,
      source: "algospecial-ohlc-api"
    }
  };
}

/**
 * Parses Kraken's headerless OHLCVT archive rows:
 * timestamp,open,high,low,close,volume,trades.
 * Kraken timestamps are Unix seconds and intervals without trades are omitted.
 * Missing intervals are reported, never synthesized.
 */
export function parseKrakenOHLCVTCSV(csv) {
  if (typeof csv !== "string" || !csv.trim()) {
    throw new Error("Archive Kraken OHLCVT vide.");
  }
  const lines = csv.replace(/^\uFEFF/, "").trim().split(/\r?\n/);
  const candles = [];
  let previousTimestamp = -Infinity;
  let missingMinutes = 0;
  let invalidRows = 0;
  for (let line = 0; line < lines.length; line++) {
    if (!lines[line].trim()) continue;
    const cells = lines[line].split(",").map(x => x.trim());
    const seconds = Number(cells[0]);
    const timestamp = seconds * 1000;
    if (!cells[0] || !finite(seconds) || !Number.isInteger(seconds) || timestamp % 60000 !== 0) {
      throw new Error(`Horodatage Kraken invalide ou non aligné à la ligne ${line + 1}.`);
    }
    // Validate the timestamp even when the OHLCVT row has the wrong number
    // of fields, so malformed rows cannot conceal duplicate/out-of-order data.
    if (timestamp <= previousTimestamp) {
      throw new Error(`Archive Kraken non chronologique ou doublon à la ligne ${line + 1}.`);
    }
    if (previousTimestamp > -Infinity) {
      const delta = timestamp - previousTimestamp;
      if (delta % 60000 !== 0) {
        throw new Error(`Pas temporel Kraken non multiple d'une minute à la ligne ${line + 1}.`);
      }
      missingMinutes += Math.max(0, delta / 60000 - 1);
    }
    previousTimestamp = timestamp;
    if (cells.length !== 7) {
      invalidRows++;
      continue;
    }
    const [open, high, low, close, volume, trades] = cells.slice(1).map(Number);
    if (![open, high, low, close, volume, trades].every(finite) ||
        high < Math.max(open, close) || low > Math.min(open, close) ||
        high < low || volume < 0 || trades < 0 || !Number.isInteger(trades)) {
      invalidRows++;
      continue;
    }
    candles.push({ timestamp, open, high, low, close, volume, trades });
  }
  if (candles.length < 3) throw new Error("Moins de trois bougies Kraken valides dans le CSV.");
  return {
    candles,
    quality: {
      rowsRead: lines.length,
      validRows: candles.length,
      invalidRows,
      missingMinutes,
      noTradeMinutes: missingMinutes,
      firstTimestamp: candles[0].timestamp,
      lastTimestamp: candles[candles.length - 1].timestamp,
      hasVolume: true,
      hasTradeCount: true,
      source: "kraken-spot-ohlcvt"
    }
  };
}

/**
 * Parses the Bitstamp provenance sidecar. Its interval convention is
 * [start_timestamp, end_timestamp), with Unix timestamps in seconds.
 */
export function parseProvenanceCSV(csv) {
  if (typeof csv !== "string" || !csv.trim()) {
    throw new Error("CSV de provenance vide.");
  }
  const lines = csv.replace(/^\uFEFF/, "").trim().split(/\r?\n/);
  const headers = lines[0].split(",").map(x => x.trim().toLowerCase());
  const required = ["start_timestamp", "end_timestamp", "duration_minutes", "flag"];
  if (required.some(key => !headers.includes(key))) {
    throw new Error("Colonnes de provenance requises : start_timestamp, end_timestamp, duration_minutes, flag.");
  }
  const column = Object.fromEntries(headers.map((h, i) => [h, i]));
  const intervals = [];
  let invalidRows = 0;
  for (let line = 1; line < lines.length; line++) {
    if (!lines[line].trim()) continue;
    const cells = lines[line].split(",");
    const startSeconds = Number(cells[column.start_timestamp]);
    const endSeconds = Number(cells[column.end_timestamp]);
    const durationMinutes = Number(cells[column.duration_minutes]);
    const flag = String(cells[column.flag] ?? "").trim().toLowerCase();
    if (!finite(startSeconds) || !finite(endSeconds) || !finite(durationMinutes) ||
        startSeconds % 60 !== 0 || endSeconds % 60 !== 0 ||
        endSeconds <= startSeconds || durationMinutes !== (endSeconds - startSeconds) / 60 ||
        !["suspected_outage", "confirmed_outage", "scheduled_maintenance"].includes(flag)) {
      invalidRows++;
      continue;
    }
    intervals.push({
      startTimestamp: startSeconds * 1000,
      endTimestamp: endSeconds * 1000,
      durationMinutes,
      flag,
      priceJump: column.price_jump === undefined || cells[column.price_jump] === ""
        ? null : Number(cells[column.price_jump]),
      reference: column.reference === undefined ? "" : String(cells[column.reference] ?? "").trim()
    });
  }
  intervals.sort((a, b) => a.startTimestamp - b.startTimestamp);
  for (let i = 1; i < intervals.length; i++) {
    if (intervals[i].startTimestamp < intervals[i - 1].endTimestamp) {
      throw new Error("Intervalles de provenance qui se chevauchent.");
    }
  }
  return { intervals, quality: { rowsRead: lines.length - 1, validRows: intervals.length, invalidRows } };
}

/**
 * Removes candles falling inside flagged provenance intervals. Zero-volume
 * candles outside those intervals are preserved: zero volume alone is not
 * proof of an outage or bad data.
 */
export function excludeProvenanceIntervals(candles, provenance, options = {}) {
  if (!Array.isArray(candles) || !Array.isArray(provenance)) {
    throw new Error("Bougies et intervalles de provenance requis.");
  }
  const excludedFlags = new Set(options.flags ?? [
    "suspected_outage", "confirmed_outage", "scheduled_maintenance"
  ]);
  const intervals = provenance.filter(x => excludedFlags.has(x.flag));
  const kept = [];
  const excluded = [];
  let intervalIndex = 0;
  for (const candle of candles) {
    while (intervalIndex < intervals.length &&
      intervals[intervalIndex].endTimestamp <= candle.timestamp) intervalIndex++;
    const active = intervals[intervalIndex];
    if (active && candle.timestamp >= active.startTimestamp &&
        candle.timestamp < active.endTimestamp) {
      excluded.push({ candle, flag: active.flag });
    } else {
      kept.push(candle);
    }
  }
  return {
    candles: kept,
    excluded,
    quality: {
      inputCandles: candles.length,
      keptCandles: kept.length,
      excludedCandles: excluded.length,
      excludedByFlag: Object.fromEntries([...excludedFlags].map(flag => [
        flag, excluded.filter(x => x.flag === flag).length
      ]))
    }
  };
}



/**
 * Parses MetaTrader 5 exported M1 CSV (comma, semicolon or tab delimited).
 * MT5 date/time values are broker-server wall time. The caller must supply
 * the verified UTC offset and the symbol's digits; <SPREAD> is in broker points.
 */
export function parseMT5XAUUSDCSV(csv, options = {}) {
  const offset = options.serverTimeOffsetMinutes;
  const priceDigits = options.priceDigits;
  if (!Number.isInteger(offset) || Math.abs(offset) > 14 * 60) {
    throw new Error("Fuseau serveur MT5 non vérifié : fournissez serverTimeOffsetMinutes.");
  }
  if (!Number.isInteger(priceDigits) || priceDigits < 0 || priceDigits > 8) {
    throw new Error("Précision MT5 XAUUSD obligatoire : fournissez priceDigits.");
  }
  if (typeof csv !== "string" || !csv.trim()) throw new Error("Export MT5 vide.");
  const lines = csv.replace(/^\uFEFF/, "").trim().split(/\r?\n/);
  const delimiter = lines[0].includes("\t") ? "\t" : lines[0].includes(";") ? ";" : ",";
  const normalize = value => value.trim().replace(/^<|>$/g, "").toLowerCase();
  const headers = lines[0].split(delimiter).map(normalize);
  const column = Object.fromEntries(headers.map((name, index) => [name, index]));
  const dateKey = headers.includes("date") ? "date" : null;
  const timeKey = headers.includes("time") ? "time" : null;
  const required = ["open", "high", "low", "close", "spread"];
  if (!dateKey || !timeKey || required.some(key => column[key] === undefined)) {
    throw new Error("Export MT5 requis : DATE, TIME, OPEN, HIGH, LOW, CLOSE et SPREAD.");
  }
  const candles = [];
  let previousTimestamp = -Infinity, missingMinutes = 0, invalidRows = 0;
  for (let line = 1; line < lines.length; line++) {
    if (!lines[line].trim()) continue;
    const cells = lines[line].split(delimiter).map(value => value.trim());
    const rawDate = cells[column[dateKey]], rawTime = cells[column[timeKey]];
    const match = /^(\d{4})[.-](\d{2})[.-](\d{2})$/.exec(rawDate);
    const clock = /^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(rawTime);
    if (!match || !clock) throw new Error("Date/heure MT5 invalide à la ligne " + (line + 1) + ".");
    const [, year, month, day] = match;
    const [, hour, minute, second = "0"] = clock;
    const wall = Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second));
    const check = new Date(wall);
    if (check.getUTCFullYear() !== Number(year) || check.getUTCMonth() !== Number(month) - 1 ||
        check.getUTCDate() !== Number(day) || check.getUTCHours() !== Number(hour) ||
        check.getUTCMinutes() !== Number(minute) || Number(second) !== 0) {
      throw new Error("Horodatage MT5 invalide ou non aligné à la minute à la ligne " + (line + 1) + ".");
    }
    const timestamp = wall - offset * 60000;
    if (timestamp <= previousTimestamp) throw new Error("Export MT5 non chronologique ou doublon à la ligne " + (line + 1) + ".");
    if (previousTimestamp > -Infinity) {
      const delta = timestamp - previousTimestamp;
      if (delta % 60000 !== 0) throw new Error("Pas temporel MT5 non multiple d'une minute.");
      missingMinutes += Math.max(0, delta / 60000 - 1);
    }
    previousTimestamp = timestamp;
    const spreadPoints = Number(cells[column.spread]);
    const candle = {
      timestamp,
      open: Number(cells[column.open]), high: Number(cells[column.high]),
      low: Number(cells[column.low]), close: Number(cells[column.close]),
      volume: column.tickvol === undefined ? null : Number(cells[column.tickvol]),
      spreadPoints,
      spreadPrice: spreadPoints * 10 ** -priceDigits,
      serverTimestamp: rawDate + " " + rawTime
    };
    if (![candle.open, candle.high, candle.low, candle.close, candle.spreadPoints, candle.spreadPrice].every(finite) ||
        candle.high < Math.max(candle.open, candle.close) || candle.low > Math.min(candle.open, candle.close) ||
        candle.high < candle.low || candle.spreadPoints <= 0 ||
        (candle.volume !== null && (!finite(candle.volume) || candle.volume < 0))) {
      invalidRows++;
      continue;
    }
    candles.push(candle);
  }
  if (candles.length < 3) throw new Error("Moins de trois bougies MT5 XAUUSD valides.");
  const uniqueSpreads = new Set(candles.map(c => c.spreadPoints));
  return {
    candles,
    quality: {
      source: "metatrader-5-export", rowsRead: lines.length - 1,
      validRows: candles.length, invalidRows, missingMinutes,
      firstTimestamp: candles[0].timestamp, lastTimestamp: candles[candles.length - 1].timestamp,
      serverTimeOffsetMinutes: offset, priceDigits,
      hasObservedSpread: true, spreadUniqueValues: uniqueSpreads.size,
      spreadConstant: uniqueSpreads.size === 1,
      minSpreadPoints: Math.min(...uniqueSpreads), maxSpreadPoints: Math.max(...uniqueSpreads)
    }
  };
}
