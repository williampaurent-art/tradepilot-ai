import test from "node:test";
import assert from "node:assert/strict";
import { assessQuantumChampionChallenge } from "../src/quantum-champion-challenge.js";

const series = (values, prefix = "day", instrument = "XAUUSD") => values.map((grossR, i) => ({
  period: prefix + "-" + String(i).padStart(3, "0"),
  instrument, grossR, costs: { spreadR: 0, commissionR: 0, slippageR: 0, verified: true, source: "verified-test-fixture" }, netR: grossR
}));
const compare = (champion, candidate, extra = {}) => assessQuantumChampionChallenge({
  champion, candidate, instrument: "XAUUSD", ...extra
});

test("candidate cannot challenge champion with too few matched periods", () => {
  const result = compare(series(Array(20).fill(0.1)), series(Array(20).fill(0.2)));
  assert.equal(result.status, "INSUFFICIENT_DATA");
  assert.equal(result.liveTrading, false);
});

test("candidate with stable paired outperformance becomes paper-shadow candidate only", () => {
  const champion = series(Array(80).fill(0.05));
  const candidate = series(Array.from({ length: 80 }, (_, i) => i % 2 ? 0.19 : 0.21));
  const result = compare(champion, candidate);
  assert.equal(result.status, "PAPER_SHADOW_CANDIDATE");
  assert.equal(result.promotion, "PAPER_SHADOW_ONLY");
  assert.equal(result.liveTrading, false);
  assert.ok(result.pairedTStatistic > 2);
});

test("candidate with no improvement is rejected", () => {
  const result = compare(series(Array(80).fill(0.1)), series(Array(80).fill(0.1)));
  assert.equal(result.status, "REJECTED");
  assert.ok(result.blockers.some(x => x.includes("surperforme pas")));
});

test("mismatched periods and duplicate periods fail closed", () => {
  const mismatch = compare(series(Array(60).fill(0.1), "a"), series(Array(60).fill(0.2), "b"));
  assert.equal(mismatch.status, "INVALID_INPUT");
  const duplicate = compare(
    [{ ...series([0.1])[0], period: "same" }, { ...series([0.2])[0], period: "same" }],
    [{ ...series([0.3])[0], period: "same" }, { ...series([0.2])[0], period: "other" }]
  );
  assert.equal(duplicate.status, "INVALID_INPUT");
});

test("excessive drawdown or losing streak rejects the challenger", () => {
  const champion = series(Array(80).fill(0.1));
  const candidateValues = Array(80).fill(0.3);
  candidateValues[30] = -20;
  const result = compare(champion, series(candidateValues));
  assert.equal(result.status, "REJECTED");
  assert.ok(result.blockers.some(x => x.includes("drawdown")));
});

test("zero-variance paired advantage does not pass statistical gate", () => {
  const result = compare(series(Array(80).fill(0.05)), series(Array(80).fill(0.2)));
  assert.equal(result.status, "REJECTED");
  assert.equal(result.pairedTStatistic, null);
});

test("challenge rejects missing or inconsistent cost ledgers", () => {
  const champion = series(Array(60).fill(0.1));
  const candidate = series(Array(60).fill(0.2));
  delete candidate[0].costs.slippageR;
  assert.equal(compare(champion, candidate).status, "INVALID_INPUT");
  const inconsistent = series(Array(60).fill(0.2));
  inconsistent[0].netR = 0.19;
  assert.equal(compare(champion, inconsistent).status, "INVALID_INPUT");
});

test("challenge keeps Gold and BTC journals isolated", () => {
  const gold = series(Array(60).fill(0.1));
  const btc = series(Array(60).fill(0.2), "btc", "BTCUSD");
  assert.equal(compare(gold, btc).status, "INVALID_INPUT");
  const result = assessQuantumChampionChallenge({ champion: btc, candidate: btc, instrument: "BTCUSD" });
  assert.equal(result.instrument, "BTCUSD");
  assert.equal(result.status, "REJECTED");
});

test("explicit costs are deducted before comparing challenger", () => {
  const champion = series(Array(80).fill(0.1));
  const candidate = series(Array.from({ length: 80 }, (_, i) => i % 2 ? 0.22 : 0.2));
  for (const row of candidate) {
    row.costs = { spreadR: 0.03, commissionR: 0.02, slippageR: 0.01, verified: true, source: "verified-test-fixture" };
    row.netR = row.grossR - 0.06;
  }
  const result = compare(champion, candidate);
  assert.equal(result.status, "PAPER_SHADOW_CANDIDATE");
  assert.equal(result.candidate.meanRPerPeriod, 0.15);
});

test("challenge rejects cost values without verified source provenance, including explicit zeros", () => {
 const champion=series(Array(60).fill(0.1));
 const candidate=series(Array(60).fill(0.2));
 candidate[0].costs.verified=false;
 assert.equal(compare(champion,candidate).status,"INVALID_INPUT");
 const zeroWithoutSource=series(Array(60).fill(0.2));
 delete zeroWithoutSource[0].costs.source;
 assert.equal(compare(champion,zeroWithoutSource).status,"INVALID_INPUT");
});
