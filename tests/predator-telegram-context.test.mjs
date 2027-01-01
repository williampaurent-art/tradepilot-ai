import test from "node:test";
import assert from "node:assert/strict";
import { buildPredatorTelegramContext, formatPredatorTelegramContext } from "../src/predator-telegram-context.js";

const now = 1_800_000_000_000;
const status = (action = "BUY", signalTs = Math.floor(now / 1000) - 120) => ({
  ok: true, mode: "SHADOW_ONLY",
  lastEvaluation: { action, signalTs, reason: "pattern research" }
});

test("marks a fresh same-direction Predator observation as concordant", () => {
  const context = buildPredatorTelegramContext(status("BUY"), { signal: "ACHAT" }, now);
  assert.equal(context.alignment, "CONCORDANT");
  assert.match(formatPredatorTelegramContext(context).join("\\n"), /simulation/);
});

test("reports disagreement without changing the main signal", () => {
  const context = buildPredatorTelegramContext(status("SELL"), { signal: "ACHAT" }, now);
  assert.equal(context.alignment, "DIVERGENT");
});

test("does not turn a Predator-only direction into a main entry", () => {
  const context = buildPredatorTelegramContext(status("BUY"), { signal: "ATTENDRE" }, now);
  assert.equal(context.alignment, "MAIN_WAIT");
  assert.match(formatPredatorTelegramContext(context).join("\\n"), /ne constitue pas un signal d'entrée/);
});

test("rejects stale or non-shadow observations", () => {
  assert.equal(buildPredatorTelegramContext(status("BUY", Math.floor(now / 1000) - 600), { signal: "ACHAT" }, now).status, "UNAVAILABLE");
  assert.equal(buildPredatorTelegramContext({ ...status(), mode: "LIVE" }, { signal: "ACHAT" }, now).status, "UNAVAILABLE");
});

test("treats an unknown Predator action as WAIT", () => {
  assert.equal(buildPredatorTelegramContext(status("MAYBE"), { signal: "ACHAT" }, now).direction, "WAIT");
});
