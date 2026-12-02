import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const html = await readFile(new URL("../public/index.html", import.meta.url), "utf8");

test("Oracle exposes a dedicated regime-specific forecast performance panel",()=>{
  assert.match(html,/id="oracleRegimePerformance"/);
  assert.match(html,/ORACLE · FIABILITÉ PAR RÉGIME/);
  assert.match(html,/Tendance/);
  assert.match(html,/Range/);
  assert.match(html,/Transition/);
  assert.match(html,/24 heures/);
});

test("Oracle regime accuracy is hidden below 30 observations and labeled by maturity",()=>{
  assert.match(html,/n>=30&&x\.directionalAccuracy!=null/);
  assert.match(html,/n>=100\?"Base plus exploitable":n>=30\?"Provisoire":"Échantillon insuffisant"/);
  assert.match(html,/ne mesurent ni la rentabilité ni les trades gagnants/);
});

test("Oracle regime panel requests the dedicated endpoint and refreshes both markets",()=>{
  assert.match(html,/\/api\/oracle\/performance\?symbol=/);
  assert.equal((html.match(/refreshOracleRegimePerformance\(\);/g)||[]).length,2);
});

test("Dashboard inline JavaScript remains syntactically valid",()=>{
  const scripts=[];
  for(const chunk of html.split("<script").slice(1)){
    const tagEnd=chunk.indexOf(">");
    if(tagEnd<0||chunk.slice(0,tagEnd).includes("src="))continue;
    scripts.push(chunk.slice(tagEnd+1).split("</script>")[0]);
  }
  assert.ok(scripts.length>0);
  for(const script of scripts)assert.doesNotThrow(()=>new vm.Script(script));
});
