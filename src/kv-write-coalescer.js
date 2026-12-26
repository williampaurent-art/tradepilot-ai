/**
 * Coalesces unchanged operational status snapshots before writing to KV.
 * Only use for dashboard/cron status keys, never for signals, alerts or history.
 * Volatile timestamps are ignored when comparing the business payload.
 */
const VOLATILE_STATUS_FIELDS = new Set([
  "generatedAt", "updatedAt", "cycleStartedAt", "cycleElapsedMs", "kvPersistedAt"
]);

function stableStatusValue(value) {
  if (Array.isArray(value)) return value.map(stableStatusValue);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.keys(value).filter(key => !VOLATILE_STATUS_FIELDS.has(key)).sort()
      .map(key => [key, stableStatusValue(value[key])])
  );
}

export async function writeKVCoalesced(env, key, value, ttl = 7 * 86400, now = Date.now()) {
  if (!env?.TP_STATE || typeof env.TP_STATE.get !== "function" || typeof env.TP_STATE.put !== "function") {
    return false;
  }
  try {
    const raw = await env.TP_STATE.get(key);
    if (raw) {
      let previous;
      try { previous = JSON.parse(raw); } catch { previous = null; }
      const persistedAt = Number(previous?.kvPersistedAt) || 0;
      const ttlMs = Math.max(60, Number(ttl) || 86400) * 1000;
      const shouldRefreshTtl = !persistedAt || now - persistedAt >= ttlMs - 86400000;
      if (!shouldRefreshTtl &&
          JSON.stringify(stableStatusValue(previous)) === JSON.stringify(stableStatusValue(value))) {
        return true;
      }
    }
    await env.TP_STATE.put(key, JSON.stringify({ ...value, kvPersistedAt: now }), {
      expirationTtl: ttl
    });
    return true;
  } catch {
    return false;
  }
}
