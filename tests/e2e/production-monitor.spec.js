import { test, expect } from "@playwright/test";

test("production dashboard opens and renders TradePilot", async ({ page }) => {
  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));

  const response = await page.goto("/", { waitUntil: "domcontentloaded" });
  expect(response, "homepage should return a response").not.toBeNull();
  expect(response.status(), "homepage HTTP status").toBe(200);
  await expect(page).toHaveTitle(/TradePilot AI/i);
  await expect(page.getByRole("heading", { name: /TradePilot AI/i }).first()).toBeVisible();

  // Allow the dashboard's asynchronous market widgets to initialize.
  await page.waitForTimeout(1500);
  expect(pageErrors, "uncaught browser JavaScript errors").toEqual([]);
});

test("health endpoint reports online service and keeps real trading disabled", async ({ request }) => {
  const response = await request.get("/health");
  expect(response.status()).toBe(200);
  const health = await response.json();

  expect(health.ok).toBe(true);
  expect(health.status).toBe("online");
  expect(health.service).toMatch(/TradePilot/i);
  expect(health.liveTrading).toBe(false);
  expect(health.build?.features?.realOrderExecution).toBe(false);
  expect(health.execution).toBe("AUCUN ORDRE REEL");
  expect(health.cronExpected).toBe("*/3 * * * *");
});

test("status endpoint remains readable for operational monitoring", async ({ request }) => {
  const response = await request.get("/status");
  expect(response.status()).toBe(200);
  const status = await response.json();

  expect(status.ok).toBe(true);
  expect(status).toHaveProperty("cron");
  expect(status).toHaveProperty("lastSignal");
  expect(status).toHaveProperty("oracleCron");
});
