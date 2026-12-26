import test from "node:test";
import assert from "node:assert/strict";
import { assessQuantumChampionChallenge } from "../src/quantum-champion-challenge.js";

const series = (values, prefix = "day") => values.map((netR, i) => ({ period: prefix + "-" + String(i).padStart(3, "0"), netR }));

test("candidate cannot challenge champion with too few matched periods", () => {
  const result = assessQuantumChampionChallenge({
    champion: series(Array(20).fill(0.1)),
    candidate: series(Array(20).fill(0.2))
  });
  assert.equal(result.status, "INSUFFICIENT_DATA");
  assert.equal(result.liveTrading, false);
});

test("candidate with stable paired outperformance becomes paper-shadow candidate only", () => {
  const champion = series(Array(80).fill(0.05));
  const candidate = series(Array.from({ length: 80 }, (_, i) => i % 2 ? 0.19 : 0.21));
  const result = assessQuantumChampionChallenge({ champion, candidate });
  assert.equal(result.status, "PAPER_SHADOW_CANDIDATE");
  assert.equal(result.promotion, "PAPER_SHADOW_ONLY");
  assert.equal(result.liveTrading, false);
  assert.ok(result.pairedTStatistic > 2);
});

test("candidate with no improvement is rejected", () => {
  const champion = series(Array(80).fill(0.1));
  const candidate = series(Array(80).fill(0.1));
  const result = assessQuantumChampionChallenge({ champion, candidate });
  assert.equal(result.status, "REJECTED");
  assert.ok(result.blockers.some(x => x.includes("surperforme pas")));
});

test("mismatched periods and duplicate periods fail closed", () => {
  const mismatch = assessQuantumChampionChallenge({
    champion: series(Array(60).fill(0.1), "a"),
    candidate: series(Array(60).fill(0.2), "b")
  });
  assert.equal(mismatch.status, "INVALID_INPUT");
  const duplicate = assessQuantumChampionChallenge({
    champion: [{ period: "same", netR: 0.1 }, { period: "same", netR: 0.2 }],
    candidate: [{ period: "same", netR: 0.3 }, { period: "other", netR: 0.2 }]
  });
  assert.equal(duplicate.status, "INVALID_INPUT");
});

test("excessive drawdown or losing streak rejects the challenger", () => {
  const champion = series(Array(80).fill(0.1));
  const candidateValues = Array(80).fill(0.3);
  candidateValues[30] = -20;
  const result = assessQuantumChampionChallenge({
    champion,
    candidate: series(candidateValues)
  });
  assert.equal(result.status, "REJECTED");
  assert.ok(result.blockers.some(x => x.includes("drawdown")));
});

test("zero-variance paired advantage does not pass statistical gate", () => {
  const result = assessQuantumChampionChallenge({
    champion: series(Array(80).fill(0.05)),
    candidate: series(Array(80).fill(0.2))
  });
  assert.equal(result.status, "REJECTED");
  assert.equal(result.pairedTStatistic, null);
});
