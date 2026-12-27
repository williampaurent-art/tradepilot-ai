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
    if (!REQUIRED.every(k => finite(candle[k])) ||
        candle.high < Math.max(candle.open, candle.close) ||
        candle.low > Math.min(candle.open, candle.close) || candle.high < candle.low ||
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
      firstTimestamp: candles[0].timestamp,
      lastTimestamp: candles[candles.length - 1].timestamp,
      hasVolume: column.volume !== undefined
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
