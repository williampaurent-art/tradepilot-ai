import test from "node:test";
import assert from "node:assert/strict";
import { getFalseBreakoutEntryBlock } from "../src/market-phase-entry-gate.js";

test("blocks BUY when the market phase is a bullish false breakout", () => {
  assert.match(
    getFalseBreakoutEntryBlock("ACHAT", "FAUSSE_CASSURE_HAUSSIERE"),
    /achat bloqué/i
  );
});

test("blocks SELL when the market phase is a bearish false breakout", () => {
  assert.match(
    getFalseBreakoutEntryBlock("VENTE", "FAUSSE_CASSURE_BAISSIERE"),
    /vente bloquée/i
  );
});

test("does not automatically reverse a failed bullish breakout into a SELL", () => {
  assert.equal(getFalseBreakoutEntryBlock("VENTE", "FAUSSE_CASSURE_HAUSSIERE"), null);
});

test("does not block a BUY in a confirmed bullish trend or unrelated phase", () => {
  assert.equal(getFalseBreakoutEntryBlock("ACHAT", "CASSURE_HAUSSIERE"), null);
  assert.equal(getFalseBreakoutEntryBlock("ACHAT", "TENDANCE_HAUSSIERE"), null);
});

test("does not block WAIT decisions", () => {
  assert.equal(getFalseBreakoutEntryBlock("ATTENDRE", "FAUSSE_CASSURE_HAUSSIERE"), null);
});
