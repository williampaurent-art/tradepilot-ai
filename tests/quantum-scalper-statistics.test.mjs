import test from "node:test";
import assert from "node:assert/strict";
import { wilsonInterval, buildQuantumPerformanceReport, assessQuantumPaperReadiness } from "../src/quantum-scalper-statistics.js";

test("Wilson interval is bounded and wider for small samples", () => {
  const small = wilsonInterval(9, 10);
  const large = wilsonInterval(90, 100);
  assert.ok(small.lower >= 0 && small.upper <= 1);
  assert.ok((small.upper - small.lower) > (large.upper - large.lower));
  assert.equal(wilsonInterval(0, 0), null);
});

test("performance report uses closed net outcomes and preserves uncertainty", () => {
  const report = buildQuantumPerformanceReport([
    { status: "WIN", netR: 1.2 }, { status: "LOSS", netR: -1 },
    { status: "FLAT", netR: 0 }, { status: "PENDING" }, { status: "INVALID" }
  ]);
  assert.equal(report.sampleSize, 3);
  assert.equal(report.netR, 0.2);
  assert.equal(report.pending, 1);
  assert.equal(report.invalid, 1);
  assert.ok(report.winRateWilson95);
});

test("insufficient sample cannot pass paper readiness", () => {
  const result = assessQuantumPaperReadiness({
    outOfSampleOutcomes: Array.from({ length: 20 }, () => ({ status: "WIN", netR: 1 }))
  });
  assert.equal(result.status, "NOT_READY");
  assert.ok(result.blockers.includes("Échantillon hors-échantillon insuffisant."));
  assert.equal(result.liveTrading, false);
});

test("strong out-of-sample record is only a paper-trading candidate", () => {
  const outcomes = Array.from({ length: 120 }, (_, i) =>
    ({ status: i < 80 ? "WIN" : "LOSS", netR: i < 80 ? 1 : -0.5 })
  );
  const result = assessQuantumPaperReadiness({ outOfSampleOutcomes: outcomes });
  assert.equal(result.status, "PAPER_TRADING_CANDIDATE");
  assert.equal(result.liveTrading, false);
  assert.match(result.interpretation, /jamais le trading réel automatique/);
});

test("negative expectancy blocks readiness even with high win rate", () => {
  const outcomes = Array.from({ length: 120 }, (_, i) =>
    ({ status: i < 110 ? "WIN" : "LOSS", netR: i < 110 ? 0.01 : -2 })
  );
  const result = assessQuantumPaperReadiness({ outOfSampleOutcomes: outcomes });
  assert.equal(result.status, "NOT_READY");
  assert.ok(result.blockers.includes("Espérance nette hors-échantillon non positive."));
});
