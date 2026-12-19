import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const html = await readFile(new URL("../public/index.html", import.meta.url), "utf8");

test("Oracle cockpit exposes the live M1 impulse radar", () => {
  assert.match(html, /Impulsion live M1/);
  assert.match(html, /liveImpulseRadar\?\.atrMultiple/);
});

test("Oracle performance cockpit shows four separate evaluation horizons", () => {
  assert.match(html, /id="dailyVisionPerformance"/);
  assert.match(html, /ORACLE PERFORMANCE · VALIDATION HISTORIQUE/);
  assert.match(html, /15 min/);
  assert.match(html, /1 heure/);
  assert.match(html, /4 heures/);
  assert.match(html, /24 heures/);
  assert.match(html, /oracle-performance-grid/);
});

test("Performance presentation discloses sample thresholds and out-of-sample uncertainty", () => {
  assert.match(html, /ÉCHANTILLON INSUFFISANT · <30/);
  assert.match(html, /TENDANCE PROVISOIRE · 30–99/);
  assert.match(html, /BASE STATISTIQUE · 100\+/);
  assert.match(html, /oracleAccuracyConfidence95/);
  assert.match(html, /Validation hors échantillon/);
  assert.match(html, /Exactitude directionnelle/);
  assert.match(html, /taux de trades gagnants/);
});

test("Performance dashboard never fabricates results when data is unavailable", () => {
  assert.match(html, /Aucune statistique n'est estimée/);
  assert.match(html, /La collecte historique n'est pas remplacée par une estimation/);
});

test("All inline dashboard JavaScript remains syntactically valid", () => {
  const scripts = [];
  for (const chunk of html.split("<script").slice(1)) {
    const tagEnd = chunk.indexOf(">");
    if (tagEnd < 0 || chunk.slice(0, tagEnd).includes("src=")) continue;
    scripts.push(chunk.slice(tagEnd + 1).split("</script>")[0]);
  }
  assert.ok(scripts.length > 0);
  for (const script of scripts) assert.doesNotThrow(() => new vm.Script(script));
});
