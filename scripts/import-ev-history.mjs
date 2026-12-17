#!/usr/bin/env node
/**
 * Offline EV Trading Labs JSON/JSON.GZ importer.
 * Usage:
 *   node scripts/import-ev-history.mjs --input data/xauusd-m1.json.gz --output /tmp/xauusd-m1.normalized.json --timeframe M1 --instrument XAUUSD
 * No network access, runtime secrets, or live-trading code is used.
 */
import { readFile, writeFile } from "node:fs/promises";
import { gunzipSync } from "node:zlib";
import { parseEvHistoricalCandles } from "../src/ev-historical-import.js";

export function decodeEvHistoricalFile(buffer, options = {}) {
  if (!Buffer.isBuffer(buffer)) throw new TypeError("Input must be a Buffer.");
  const isGzip = buffer.length >= 2 && buffer[0] === 0x1f && buffer[1] === 0x8b;
  let decoded;
  try {
    decoded = isGzip ? gunzipSync(buffer).toString("utf8") : buffer.toString("utf8");
  } catch {
    return { status: "INVALID_INPUT", errors: ["Archive gzip illisible."], bars: [] };
  }
  const parsed = parseEvHistoricalCandles(decoded, options);
  if (parsed.status !== "OK") return parsed;
  return {
    ...parsed,
    metadata: {
      ...parsed.metadata,
      inputCompression: isGzip ? "GZIP" : "NONE",
      normalizedFormat: "TRADEPILOT_HISTORICAL_OHLC_V1"
    }
  };
}

function readArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith("--")) throw new Error("Argument inattendu: " + argv[i]);
    const key = argv[i].slice(2);
    const value = argv[++i];
    if (!value || value.startsWith("--")) throw new Error("Valeur manquante pour --" + key);
    if (!["input", "output", "timeframe", "instrument"].includes(key)) {
      throw new Error("Option inconnue: --" + key);
    }
    args[key] = value;
  }
  if (!args.input || !args.output) {
    throw new Error("Usage: --input fichier.json[.gz] --output fichier.json [--timeframe M1] [--instrument XAUUSD]");
  }
  return args;
}

async function main() {
  let args;
  try { args = readArgs(process.argv.slice(2)); }
  catch (error) { console.error(error.message); process.exitCode = 2; return; }
  const timeframe = args.timeframe || "M1";
  const instrument = args.instrument || "XAUUSD";
  let result;
  try {
    const input = await readFile(args.input);
    result = decodeEvHistoricalFile(input, { timeframe, instrument });
  } catch (error) {
    console.error("Lecture impossible:", error.message);
    process.exitCode = 2;
    return;
  }
  if (result.status !== "OK") {
    console.error(JSON.stringify({ status: result.status, errors: result.errors }, null, 2));
    process.exitCode = 1;
    return;
  }
  const output = {
    schema: "TRADEPILOT_HISTORICAL_OHLC_V1",
    instrument: result.instrument,
    timeframe: result.timeframe,
    barCount: result.bars.length,
    firstBarOpenUtc: new Date(result.bars[0].openTime).toISOString(),
    lastBarOpenUtc: new Date(result.bars.at(-1).openTime).toISOString(),
    metadata: result.metadata,
    bars: result.bars
  };
  try { await writeFile(args.output, JSON.stringify(output)); }
  catch (error) {
    console.error("Écriture impossible:", error.message);
    process.exitCode = 2;
    return;
  }
  console.log(JSON.stringify({
    status: "OK",
    instrument,
    timeframe,
    barCount: result.bars.length,
    firstBarOpenUtc: output.firstBarOpenUtc,
    lastBarOpenUtc: output.lastBarOpenUtc,
    output: args.output,
    liveTrading: false
  }, null, 2));
}

if (process.argv[1] && import.meta.url === new URL("file://" + process.argv[1]).href) {
  await main();
}
