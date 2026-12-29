import test from "node:test";
import assert from "node:assert/strict";
import { getFalseBreakoutEntryBlock } from "../src/market-phase-entry-gate.js";

test("blocks BUY when the market phase is a bullish false breakout", () => {
  assert.match(getFalseBreakoutEntryBlock("ACHAT", "FAUSSE_CASSURE_HAUSSIERE"), /achat bloqué/i);
});

test("blocks SELL when the market phase is a bearish false breakout", () => {
  assert.match(getFalseBreakoutEntryBlock("VENTE", "FAUSSE_CASSURE_BAISSIERE"), /vente bloquée/i);
});

test("does not automatically reverse a failed bullish breakout into a SELL", () => {
  assert.equal(getFalseBreakoutEntryBlock("VENTE", "FAUSSE_CASSURE_HAUSSIERE"), null);
});

test("blocks BUY chasing an unconfirmed bullish breakout", () => {
  assert.match(getFalseBreakoutEntryBlock("ACHAT", "CASSURE_EN_ATTENTE", "EN_ATTENTE_CONFIRMATION", "HAUSSIER"), /cassure haussière non confirmée/i);
});

test("blocks SELL chasing an unconfirmed bearish breakout", () => {
  assert.match(getFalseBreakoutEntryBlock("VENTE", "CASSURE_EN_ATTENTE", "EN_ATTENTE_CONFIRMATION", "BAISSIER"), /cassure baissière non confirmée/i);
});

test("does not block a confirmed breakout or a pending breakout in the opposite direction", () => {
  assert.equal(getFalseBreakoutEntryBlock("ACHAT", "CASSURE_HAUSSIERE", "CONFIRMEE", "HAUSSIER"), null);
  assert.equal(getFalseBreakoutEntryBlock("VENTE", "CASSURE_EN_ATTENTE", "EN_ATTENTE_CONFIRMATION", "HAUSSIER"), null);
});

test("blocks unresolved transition regimes but permits confirmed structure", () => {
  assert.match(getFalseBreakoutEntryBlock("ACHAT", "TRANSITION", "AUCUNE", "NEUTRE", "TRANSITION"), /Marché en transition/);
  assert.equal(getFalseBreakoutEntryBlock("ACHAT", "TRANSITION", "CONFIRMEE", "HAUSSIER", "TRANSITION"), null);
  assert.equal(getFalseBreakoutEntryBlock("VENTE", "TRANSITION", "RETEST", "BAISSIER", "TRANSITION"), null);
});

test("does not block a BUY in a confirmed bullish trend or unrelated phase", () => {
  assert.equal(getFalseBreakoutEntryBlock("ACHAT", "CASSURE_HAUSSIERE"), null);
  assert.equal(getFalseBreakoutEntryBlock("ACHAT", "TENDANCE_HAUSSIERE"), null);
});

test("does not block WAIT decisions", () => {
  assert.equal(getFalseBreakoutEntryBlock("ATTENDRE", "FAUSSE_CASSURE_HAUSSIERE"), null);
  assert.equal(getFalseBreakoutEntryBlock("ATTENDRE", "CASSURE_EN_ATTENTE", "EN_ATTENTE_CONFIRMATION", "HAUSSIER", "TRANSITION"), null);
});
