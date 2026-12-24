const base = new URL(process.env.TRADEPILOT_BASE_URL || "https://tradepilot-ai.williampaurent.workers.dev");
const failures = [];
const checks = [];

async function get(path) {
  const response = await fetch(new URL(path, base), {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(15000)
  });
  let body = null;
  try { body = await response.json(); } catch {}
  return { status: response.status, body };
}
function check(name, passed, detail = "") {
  checks.push({ name, passed, detail });
  if (!passed) failures.push(name);
}

const health = await get("/health");
check("Worker responds", health.status === 200 && health.body?.ok === true, "HTTP " + health.status);
check("D1 binding present", health.body?.d1Configured === true);
check("Real trading remains disabled", health.body?.liveTrading === false);

const status = await get("/status");
check("Status endpoint responds", status.status === 200 && status.body?.ok === true, "HTTP " + status.status);
const cronAt = Date.parse(status.body?.cron?.updatedAt || "");
const cronAgeMs = Number.isFinite(cronAt) ? Date.now() - cronAt : Infinity;
check("Cron recently completed", status.body?.cron?.status === "COMPLETED" && cronAgeMs >= -60000 && cronAgeMs <= 10 * 60 * 1000,
  Number.isFinite(cronAgeMs) ? "age_seconds=" + Math.round(cronAgeMs / 1000) : "missing cron timestamp");
check("Telegram destination configured", health.body?.telegramGroupConfigured === true);

const config = await get("/api/public-config");
check("Supabase public config responds", config.status === 200 && config.body?.ok === true, "HTTP " + config.status);
check("Supabase URL and publishable key present",
  typeof config.body?.supabaseUrl === "string" &&
  config.body.supabaseUrl.startsWith("https://") &&
  typeof config.body?.publishableKey === "string" &&
  config.body.publishableKey.length > 10);

for (const path of ["/api/account", "/api/bots", "/api/portal"]) {
  const response = await get(path);
  check("Authentication enforced on " + path, response.status === 401, "HTTP " + response.status);
}

for (const item of checks) {
  console.log((item.passed ? "PASS " : "FAIL ") + item.name + (item.detail ? " — " + item.detail : ""));
}
console.log("\n" + (failures.length ? failures.length + " check(s) failed." : checks.length + " checks passed."));
if (failures.length) process.exitCode = 1;
