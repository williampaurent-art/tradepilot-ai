import test from "node:test";
import assert from "node:assert/strict";
import { writeKVCoalesced } from "../src/kv-write-coalescer.js";

function memoryKV() {
  const values = new Map();
  let writes = 0;
  return {
    values,
    get writes() { return writes; },
    binding: {
      async get(key) { return values.get(key) ?? null; },
      async put(key, value, options) { writes++; values.set(key, value); return options; }
    }
  };
}

test("unchanged status payload skips redundant KV writes despite volatile timestamps", async () => {
  const kv = memoryKV();
  const env = { TP_STATE: kv.binding };
  assert.equal(await writeKVCoalesced(env, "cron_status", { status: "RUNNING", updatedAt: "a" }, 604800, 1000), true);
  assert.equal(await writeKVCoalesced(env, "cron_status", { status: "RUNNING", updatedAt: "b" }, 604800, 2000), true);
  assert.equal(kv.writes, 1);
  const stored = JSON.parse(kv.values.get("cron_status"));
  assert.equal(stored.updatedAt, "a");
});

test("changed operational status is persisted", async () => {
  const kv = memoryKV();
  const env = { TP_STATE: kv.binding };
  await writeKVCoalesced(env, "oracle_cron_status", { status: "OK" }, 604800, 1000);
  await writeKVCoalesced(env, "oracle_cron_status", { status: "ERROR" }, 604800, 2000);
  assert.equal(kv.writes, 2);
  assert.equal(JSON.parse(kv.values.get("oracle_cron_status")).status, "ERROR");
});

test("unchanged status refreshes TTL before expiration", async () => {
  const kv = memoryKV();
  const env = { TP_STATE: kv.binding };
  await writeKVCoalesced(env, "customer_bot_cron", { ok: true }, 604800, 1000);
  await writeKVCoalesced(env, "customer_bot_cron", { ok: true }, 604800, 1000 + (604800 - 3600) * 1000);
  assert.equal(kv.writes, 2);
});

test("missing KV binding fails safely", async () => {
  assert.equal(await writeKVCoalesced({}, "cron_status", { status: "RUNNING" }), false);
});
