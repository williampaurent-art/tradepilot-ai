#!/usr/bin/env node
/**
 * Download XAUUSD M1 Bid and Ask candles from Dukascopy via dukascopy-node.
 * Writes resumable monthly gzip chunks and one importer-compatible JSON.GZ file.
 * Research only: no broker connection, credentials, or order execution.
 */
import { getHistoricalRates } from "dukascopy-node";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { once } from "node:events";
import { createGzip, gunzipSync } from "node:zlib";
import { finished } from "node:stream/promises";
import {
  buildDukascopyHistoricalRows,
  getUtcMonthRanges,
  validateDukascopyEvRows
} from "../src/dukascopy-history.js";

function readArgs(argv) {
  const args = { from: "2021-12-28", to: "2026-12-28", outputDir: "data/dukascopy" };
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i];
    const value = argv[++i];
    if (!value || value.startsWith("--")) throw new Error("Missing value for " + key);
    if (key === "--from") args.from = value;
    else if (key === "--to") args.to = value;
    else if (key === "--output-dir") args.outputDir = value;
    else throw new Error("Unknown option: " + key);
  }
  return args;
}

function monthFileName(range) {
  return `xauusd-m1-${range.from}-${range.to}.json.gz`;
}

async function readMonth(path) {
  try {
    const compressed = await readFile(path);
    const rows = JSON.parse(gunzipSync(compressed).toString("utf8"));
    validateDukascopyEvRows(rows);
    return rows;
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw new Error("Existing month file failed validation (" + path + "): " + error.message);
  }
}

async function downloadSide(range, priceType) {
  return getHistoricalRates({
    instrument: "xauusd",
    dates: { from: range.from, to: range.to },
    timeframe: "m1",
    priceType,
    format: "json",
    volumes: true,
    ignoreFlats: true,
    batchSize: 5,
    pauseBetweenBatchesMs: 2000,
    retryCount: 3,
    rateLimitRetryCount: 3,
    retryOnEmpty: true,
    useCache: true
  });
}

async function writeCompressedJsonArray(outputPath, ranges, outputDir) {
  const temporaryPath = outputPath + ".tmp";
  const output = createWriteStream(temporaryPath);
  const gzip = createGzip({ level: 9 });
  gzip.pipe(output);
  const write = async chunk => {
    if (!gzip.write(chunk)) await once(gzip, "drain");
  };
  let first = true;
  let totalBars = 0;
  let firstTimestamp = null;
  let lastTimestamp = null;
  await write("[");
  for (const range of ranges) {
    const path = `${outputDir}/monthly/${monthFileName(range)}`;
    const rows = await readMonth(path);
    if (!rows) throw new Error("Missing validated month chunk: " + path);
    for (const row of rows) {
      if (lastTimestamp !== null && row.ts <= lastTimestamp) {
        throw new Error("Duplicate or out-of-order timestamp while merging " + path);
      }
      await write((first ? "" : ",") + JSON.stringify(row));
      first = false;
      firstTimestamp ??= row.ts;
      lastTimestamp = row.ts;
      totalBars++;
    }
  }
  await write("]");
  gzip.end();
  await finished(output);
  await rename(temporaryPath, outputPath);
  return { totalBars, firstTimestamp, lastTimestamp };
}

async function main() {
  const args = readArgs(process.argv.slice(2));
  const ranges = getUtcMonthRanges(args.from, args.to);
  const monthlyDir = args.outputDir + "/monthly";
  await mkdir(monthlyDir, { recursive: true });

  for (let index = 0; index < ranges.length; index++) {
    const range = ranges[index];
    const path = monthlyDir + "/" + monthFileName(range);
    const existing = await readMonth(path);
    if (existing) {
      console.log(`[${index + 1}/${ranges.length}] Reuse ${range.from} → ${range.to}: ${existing.length} M1 bars`);
      continue;
    }

    console.log(`[${index + 1}/${ranges.length}] Download XAUUSD M1 Bid: ${range.from} → ${range.to}`);
    const bid = await downloadSide(range, "bid");
    console.log(`[${index + 1}/${ranges.length}] Download XAUUSD M1 Ask: ${range.from} → ${range.to}`);
    const ask = await downloadSide(range, "ask");
    const rows = buildDukascopyHistoricalRows(bid, ask);
    validateDukascopyEvRows(rows);
    const temporaryPath = path + ".tmp";
    await writeFile(temporaryPath, createGzip({ level: 9 }).end ? gzipSync(JSON.stringify(rows), { level: 9 }) : Buffer.alloc(0));
    await rename(temporaryPath, path);
    console.log(`[${index + 1}/${ranges.length}] Saved ${rows.length} aligned Bid/Ask candles`);
  }

  const stem = `xauusd-m1-${args.from}-${args.to}`;
  const finalPath = args.outputDir + "/" + stem + ".json.gz";
  const summary = await writeCompressedJsonArray(finalPath, ranges, args.outputDir);
  const manifest = {
    schema: "TRADEPILOT_HISTORICAL_OHLC_V1",
    instrument: "XAUUSD",
    timeframe: "M1",
    source: "Dukascopy public historical feed via dukascopy-node 1.52.0",
    dateRange: { fromInclusive: args.from, toExclusive: args.to },
    timestampUnit: "UNIX_SECONDS",
    timestampBasis: "BAR_OPEN_UTC",
    priceSides: ["BID", "ASK"],
    monthlyChunks: ranges.length,
    ...summary,
    firstBarOpenUtc: new Date(summary.firstTimestamp * 1000).toISOString(),
    lastBarOpenUtc: new Date(summary.lastTimestamp * 1000).toISOString(),
    missingMinutesAreNotSynthesized: true,
    liveTrading: false
  };
  await writeFile(args.outputDir + "/" + stem + ".manifest.json", JSON.stringify(manifest, null, 2) + "\n");
  console.log(JSON.stringify({ status: "OK", ...manifest, output: finalPath }, null, 2));
}

import { gzipSync } from "node:zlib";
await main();
