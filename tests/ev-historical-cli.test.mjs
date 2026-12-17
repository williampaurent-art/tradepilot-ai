import test from "node:test";
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import { decodeEvHistoricalFile } from "../scripts/import-ev-history.mjs";

const rows = [{
  ts: 1700000000, o: 2000, h: 2002, l: 1999, c: 2001,
  ao: 2000.2, ah: 2002.2, al: 1999.2, ac: 2001.2, v: 10
}];

test("offline importer transparently decodes gzip JSON archives", () => {
  const archive = gzipSync(Buffer.from(JSON.stringify(rows)));
  const result = decodeEvHistoricalFile(archive, { timeframe: "M1", instrument: "XAUUSD" });
  assert.equal(result.status, "OK");
  assert.equal(result.bars.length, 1);
  assert.equal(result.metadata.inputCompression, "GZIP");
  assert.equal(result.metadata.liveTrading, false);
});

test("offline importer accepts uncompressed JSON and rejects corrupt gzip", () => {
  const plain = decodeEvHistoricalFile(Buffer.from(JSON.stringify(rows)), { timeframe: "M5" });
  assert.equal(plain.status, "OK");
  assert.equal(plain.metadata.inputCompression, "NONE");
  const corrupt = decodeEvHistoricalFile(Buffer.from([0x1f, 0x8b, 0x00]));
  assert.equal(corrupt.status, "INVALID_INPUT");
  assert.match(corrupt.errors[0], /gzip/);
});
