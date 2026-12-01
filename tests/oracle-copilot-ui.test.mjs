import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const html = await readFile(new URL("../public/index.html", import.meta.url), "utf8");

test("Oracle decision-first cockpit exposes next move and three conditional scenarios", () => {
  assert.match(html, /id="oracleNextMove"/);
  assert.match(html, /id="oracleScenarioCards"/);
  assert.match(html, /WHAT HAPPENS NEXT/);
  assert.match(html, /Déclencheur à surveiller/);
  assert.match(html, /Invalidation \/ prudence/);
});

test("Oracle cockpit distinguishes ranking scores from probabilities and blocks conflicted horizons", () => {
  assert.match(html, /Score de classement relatif — pas une probabilité/);
  assert.match(html, /const conflicts=matrix\.mode==="CONFLIT_MULTI_HORIZON"/);
  assert.match(html, /Horizons en conflit · attendre/);
  assert.match(html, /f\.status==="SCENARIOS_CONDITIONNELS"&&!conflicts/);
});

test("dashboard inline JavaScript remains syntactically valid", () => {
  const scripts = [];
  for (const chunk of html.split("<script").slice(1)) {
    const tagEnd = chunk.indexOf(">");
    if (tagEnd < 0 || chunk.slice(0, tagEnd).includes("src=")) continue;
    scripts.push(chunk.slice(tagEnd + 1).split("</script>")[0]);
  }
  assert.ok(scripts.length > 0);
  for (const script of scripts) assert.doesNotThrow(() => new vm.Script(script));
});
