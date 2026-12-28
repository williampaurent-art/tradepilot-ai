import test from "node:test";
import assert from "node:assert/strict";
import {
  createAbsorptionShadowJournal,
  updateAbsorptionShadowJournal,
  summarizeAbsorptionShadowJournal
} from "../src/tradepilot-absorption-shadow-journal.js";

const bar = (ts, overrides = {}) => ({
  ts, o: 100, h: 102, l: 98, c: 100, ...overrides
});
const history = (count = 200) => Array.from({ length: count }, (_, i) => bar(i * 60));
const signalAt = (timestamp) => (bars) => bars.at(-1)?.ts === timestamp
  ? { action: "BUY", status: "SHADOW_ONLY", features: { fixture: true } }
  : { action: "WAIT", status: "SHADOW_ONLY" };

test("opens one paper position at next contiguous M1 Bid open plus fixed spread", () => {
  const bars = [...history(), bar(12000, { o: 100, h: 102, l: 98, c: 101 })];
  const journal = updateAbsorptionShadowJournal({
    journal: createAbsorptionShadowJournal(),
    bars,
    signalBuilder: signalAt(11940)
  });
  assert.equal(journal.openTrade.entryTs, 12000);
  assert.equal(journal.openTrade.entryAsk, 100.2);
  assert.equal(journal.openTrade.targetBid, 105.2);
  assert.equal(journal.openTrade.stopBid, 95.2);
  assert.equal(journal.trades.length, 0);
});

test("closes TP on target touch and is idempotent on overlapping candle batches", () => {
  const first = [...history(), bar(12000, { o: 100, h: 102, l: 98, c: 101 })];
  const opened = updateAbsorptionShadowJournal({
    journal: createAbsorptionShadowJournal(), bars: first, signalBuilder: signalAt(11940)
  });
  const next = updateAbsorptionShadowJournal({
    journal: opened,
    bars: [...first.slice(-200), bar(12060, { o: 101, h: 106, l: 100, c: 105 })],
    signalBuilder: signalAt(11940)
  });
  assert.equal(next.openTrade, null);
  assert.equal(next.trades.length, 1);
  assert.equal(next.trades[0].outcome, "TP");
  assert.equal(next.trades[0].pnl, 5);
  const duplicate = updateAbsorptionShadowJournal({
    journal: next,
    bars: [...first.slice(-200), bar(12060, { o: 101, h: 106, l: 100, c: 105 })],
    signalBuilder: signalAt(11940)
  });
  assert.equal(duplicate.trades.length, 1);
});

test("resolves same-candle TP and SL collision conservatively as SL", () => {
  const bars = [...history(), bar(12000, { o: 100, h: 106, l: 94, c: 100 })];
  const journal = updateAbsorptionShadowJournal({
    journal: createAbsorptionShadowJournal(), bars, signalBuilder: signalAt(11940)
  });
  assert.equal(journal.openTrade, null);
  assert.equal(journal.trades.length, 1);
  assert.equal(journal.trades[0].outcome, "SL");
  assert.equal(journal.trades[0].pnl, -5);
});

test("closes an open paper trade at last executable Bid close when a quote gap occurs", () => {
  const first = [...history(), bar(12000, { o: 100, h: 102, l: 98, c: 101 })];
  const opened = updateAbsorptionShadowJournal({
    journal: createAbsorptionShadowJournal(), bars: first, signalBuilder: signalAt(11940)
  });
  const afterGap = updateAbsorptionShadowJournal({
    journal: opened,
    bars: [...first.slice(-200), bar(12120, { o: 103, h: 104, l: 102, c: 103 })],
    signalBuilder: signalAt(11940)
  });
  assert.equal(afterGap.trades.length, 1);
  assert.equal(afterGap.trades[0].outcome, "GAP");
  assert.equal(afterGap.trades[0].exitBid, 101);
  assert.equal(afterGap.trades[0].pnl, 0.8);
});

test("closes after 240 contiguous M1 bars without TP or SL", () => {
  const first = [...history(), bar(12000, { o: 100, h: 102, l: 98, c: 100 })];
  let journal = updateAbsorptionShadowJournal({
    journal: createAbsorptionShadowJournal(), bars: first, signalBuilder: signalAt(11940)
  });
  const rest = Array.from({ length: 239 }, (_, i) => bar(12060 + i * 60, { o: 100, h: 102, l: 98, c: 101 }));
  journal = updateAbsorptionShadowJournal({
    journal, bars: [...first.slice(-200), ...rest], signalBuilder: () => ({ action: "WAIT" })
  });
  assert.equal(journal.openTrade, null);
  assert.equal(journal.trades[0].outcome, "TIMEOUT");
  assert.equal(journal.trades[0].holdBars, 240);
});

test("summarizes only closed paper outcomes and labels the ledger paper-only", () => {
  const bars = [...history(), bar(12000, { o: 100, h: 106, l: 100, c: 105 })];
  const journal = updateAbsorptionShadowJournal({
    journal: createAbsorptionShadowJournal(), bars, signalBuilder: signalAt(11940)
  });
  const summary = summarizeAbsorptionShadowJournal(journal);
  assert.equal(summary.mode, "PAPER_ONLY");
  assert.equal(summary.closedTrades, 1);
  assert.equal(summary.tp, 1);
  assert.equal(summary.tpFirstPct, 100);
});
