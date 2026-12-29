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

test("blocks a directional entry while a same-direction breakout awaits confirmation", () => {
  assert.match(
    getFalseBreakoutEntryBlock("ACHAT", "CASSURE_HAUSSIERE", {
      breakoutState: "EN_ATTENTE_CONFIRMATION", breakoutDirection: "HAUSSIER"
    }),
    /Cassure haussière non confirmée/
  );
  assert.match(
    getFalseBreakoutEntryBlock("VENTE", "CASSURE_BAISSIERE", {
      breakoutState: "EN_ATTENTE_CONFIRMATION", breakoutDirection: "BAISSIER"
    }),
    /Cassure baissière non confirmée/
  );
});

test("does not block a breakout already confirmed or retested", () => {
  assert.equal(getFalseBreakoutEntryBlock("ACHAT", "CASSURE_HAUSSIERE", {
    breakoutState: "CONFIRMEE", breakoutDirection: "HAUSSIER"
  }), null);
  assert.equal(getFalseBreakoutEntryBlock("VENTE", "RETEST_BAISSIER", {
    breakoutState: "RETEST", breakoutDirection: "BAISSIER"
  }), null);
});

test("blocks unresolved transition regimes but permits confirmed structure", () => {
  assert.match(getFalseBreakoutEntryBlock("ACHAT", "TRANSITION", {
    regime: "TRANSITION", breakoutState: "AUCUNE"
  }), /Marché en transition/);
  assert.equal(getFalseBreakoutEntryBlock("ACHAT", "TRANSITION", {
    regime: "TRANSITION", breakoutState: "CONFIRMEE"
  }), null);
});

test("does not block a BUY in a confirmed bullish trend or unrelated phase", () => {
  assert.equal(getFalseBreakoutEntryBlock("ACHAT", "CASSURE_HAUSSIERE"), null);
  assert.equal(getFalseBreakoutEntryBlock("ACHAT", "TENDANCE_HAUSSIERE"), null);
});

test("does not block WAIT decisions", () => {
  assert.equal(getFalseBreakoutEntryBlock("ATTENDRE", "FAUSSE_CASSURE_HAUSSIERE"), null);
});
