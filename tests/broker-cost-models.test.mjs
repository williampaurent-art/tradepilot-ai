import test from "node:test";
import assert from "node:assert/strict";
import {
  ULTIMA_XAUUSD_STP_REFERENCE,
  buildUltimaXauusdStpCostModel
} from "../src/broker-cost-models.mjs";

test("Ultima standard XAUUSD STP converts observed points into price costs", () => {
  const model = buildUltimaXauusdStpCostModel({
    observedSpreadPoints: 25,
    priceDigits: 2,
    slippagePricePerSide: 0.03
  });
  assert.equal(ULTIMA_XAUUSD_STP_REFERENCE.contractSizeOuncesPerLot, 100);
  assert.equal(model.spread, 0.25);
  assert.equal(model.slippage, 0.03);
  assert.equal(model.commissionPerUnit, 0);
  assert.equal(model.contractSizeOuncesPerLot, 100);
  assert.equal(model.researchOnly, true);
  assert.equal(model.productionEligible, false);
});

test("commission per ounce is converted from round-turn per-lot commission", () => {
  const model = buildUltimaXauusdStpCostModel({
    observedSpreadPoints: 10,
    priceDigits: 2,
    slippagePricePerSide: 0.01,
    commissionUsdPerLotRoundTurn: 7,
    contractSizeOuncesPerLot: 100
  });
  assert.equal(model.commissionPerUnit, 0.07);
});

test("missing observed spread or slippage is rejected instead of guessed", () => {
  assert.throws(() => buildUltimaXauusdStpCostModel({
    priceDigits: 2, slippagePricePerSide: 0.02
  }), /spread XAUUSD réellement observé/);
  assert.throws(() => buildUltimaXauusdStpCostModel({
    observedSpreadPoints: 20, priceDigits: 2
  }), /slippage par côté/);
});

test("invalid symbol precision and negative costs are rejected", () => {
  assert.throws(() => buildUltimaXauusdStpCostModel({
    observedSpreadPoints: 20, priceDigits: -1, slippagePricePerSide: 0
  }), /nombre de décimales/);
  assert.throws(() => buildUltimaXauusdStpCostModel({
    observedSpreadPoints: 20, priceDigits: 2, slippagePricePerSide: -0.01
  }), /slippage par côté/);
});
