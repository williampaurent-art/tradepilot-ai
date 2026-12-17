export function getKrakenTradeFreshness(payload, now = Date.now(), maxAgeSeconds = 60) {
  const result = payload?.result || {};
  const pairKey = Object.keys(result).find(key => key !== "last");
  const trades = pairKey && Array.isArray(result[pairKey]) ? result[pairKey] : [];
  const timestamps = trades
    .map(trade => Number(Array.isArray(trade) ? trade[2] : NaN) * 1000)
    .filter(timestamp => Number.isFinite(timestamp) && timestamp > 0);
  if (!timestamps.length || !Number.isFinite(now)) return null;
  const lastTradeAt = Math.max(...timestamps);
  const ageSeconds = (now - lastTradeAt) / 1000;
  if (!Number.isFinite(ageSeconds) || ageSeconds < 0 ||
      !Number.isFinite(maxAgeSeconds) || maxAgeSeconds < 0 || ageSeconds > maxAgeSeconds) return null;
  return {
    lastTradeTimestamp: new Date(lastTradeAt).toISOString(),
    lastTradeAgeSeconds: Number(ageSeconds.toFixed(1))
  };
}
