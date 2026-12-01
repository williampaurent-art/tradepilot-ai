import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const html = await readFile(new URL("../public/index.html", import.meta.url), "utf8");

test("Oracle exposes a dedicated Market Regime Intelligence summary above timeframe details", () => {
  assert.match(html, /id="regimeIntelligenceSummary"/);
  assert.match(html, /Market Regime Intelligence/);
  assert.match(html, /Détail par unité de temps/);
  assert.match(html, /Horizons supérieurs/);
});

test("Regime summary reuses existing six-timeframe analysis and requires live data quality", () => {
  assert.match(html, /function renderRegimeIntelligence\(d\)/);
  assert.match(html, /frames\.find\(x=>x\.timeframe===tf&&x\.ok\)/);
  assert.match(html, /market\.open===true&&a\?\.dataQuality\?\.ok===true/);
  assert.match(html, /renderRegimeIntelligence\(d\);/);
});

test("Regime interpretation flags incomplete coverage, higher-timeframe conflicts and unconfirmed breakouts", () => {
  assert.match(html, /valid\.length<4/);
  assert.match(html, /CONFLIT H1 \/ H4 \/ D1/);
  assert.match(html, /EN_ATTENTE_CONFIRMATION/);
  assert.match(html, /FAUSSE_CASSURE/);
  assert.match(html, /Ne pas anticiper/);
});

test("Regime summary labels ADX as descriptive and does not manufacture probabilities", () => {
  assert.match(html, /ADX moyen/);
  assert.match(html, /indicateur descriptif/);
  assert.match(html, /Score heuristique, non probabiliste/);
});

test("Dashboard inline JavaScript remains syntactically valid", () => {
  const scripts = [];
  for (const chunk of html.split("<script").slice(1)) {
    const tagEnd = chunk.indexOf(">");
    if (tagEnd < 0 || chunk.slice(0, tagEnd).includes("src=")) continue;
    scripts.push(chunk.slice(tagEnd + 1).split("</script>")[0]);
  }
  assert.ok(scripts.length > 0);
  for (const script of scripts) assert.doesNotThrow(() => new vm.Script(script));
});
