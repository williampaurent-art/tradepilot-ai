import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const html = await readFile(new URL("../public/index.html", import.meta.url), "utf8");

test("Oracle exposes a dedicated liquidity intelligence panel", () => {
  assert.match(html, /id="oracleLiquidityPanel"/);
  assert.match(html, /LIQUIDITY INTELLIGENCE · CARTE DES NIVEAUX/);
  assert.match(html, /Liquidité acheteuse · au-dessus/);
  assert.match(html, /Liquidité vendeuse · en dessous/);
  assert.match(html, /REVERSAL HUNTER/);
});

test("Liquidity panel uses the existing confirmed liquidity map and nearest directional pools", () => {
  assert.match(html, /data\?\.liquidityMap/);
  assert.match(html, /BUY_SIDE_LIQUIDITY/);
  assert.match(html, /SELL_SIDE_LIQUIDITY/);
  assert.match(html, /sourceTimeframes/);
  assert.match(html, /structureConfirmations/);
});

test("Liquidity panel distinguishes live quotes from observation-only reference prices", () => {
  assert.match(html, /map\.priceSource==="LIVE_QUOTE"/);
  assert.match(html, /Mode observation · prix de référence non live/);
  assert.match(html, /referencePrice!==null/);
});

test("Liquidity presentation warns that OHLC pools are estimates, not order-book data", () => {
  assert.match(html, /pas des données de carnet/);
  assert.match(html, /Un sweep isolé ne constitue pas un signal d'entrée/);
  assert.match(html, /Score heuristique, non probabiliste/);
});

test("Liquidity intelligence is refreshed for both supported Oracle markets", () => {
  assert.equal((html.match(/renderLiquidityIntelligence\(d\);/g) || []).length, 2);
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
