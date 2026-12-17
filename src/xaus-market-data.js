const BASE_URL = "https://xaus.com/api/v1";
const REQUEST_TIMEOUT_MS = 8_000;
const MAX_SPOT_AGE_SECONDS = 180;

const CHART_REQUESTS = Object.freeze({
  M1: { range: "1d", interval: "1m", durationMs: 60_000 },
  M5: { range: "5d", interval: "5m", durationMs: 300_000 },
  H1: { range: "3mo", interval: "1h", durationMs: 3_600_000 },
  D1: { range: "2y", interval: "1d", durationMs: 86_400_000 }
});

function finite(value) {
  return value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value));
}

async function requestJson(path, params, fetchImpl) {
  const url = new URL(BASE_URL + path);
  for (const [key, value] of Object.entries(params || {})) url.searchParams.set(key, String(value));
  const response = await fetchImpl(url.toString(), {
    method: "GET",
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  });
  if (!response.ok) throw new Error("XAUS " + path + " : HTTP " + response.status);
  const payload = await response.json();
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("Réponse XAUS invalide : objet JSON attendu.");
  }
  return payload;
}

function readAgeSeconds(payload, now) {
  const reported = Number(payload?.data_state?.age_seconds);
  if (Number.isFinite(reported) && reported >= 0) return reported;
  const asOf = Date.parse(payload?.data_state?.as_of || payload?.price_as_of || "");
  if (!Number.isFinite(asOf)) return null;
  const age = (now - asOf) / 1000;
  return Number.isFinite(age) && age >= 0 ? age : null;
}

function normalizeChartPoints(payload, durationMs, now) {
  if (!Array.isArray(payload?.points)) throw new Error("XAUS chart : tableau points absent.");
  const bars = payload.points.map(point => {
    const time = Number(point?.t) * 1000;
    return {
      time,
      open: Number(point?.o),
      high: Number(point?.h),
      low: Number(point?.l),
      close: Number(point?.c),
      isOpen: false
    };
  }).filter(bar =>
    Number.isFinite(bar.time) && bar.time + durationMs <= now &&
    Number.isFinite(bar.open) && Number.isFinite(bar.high) &&
    Number.isFinite(bar.low) && Number.isFinite(bar.close) &&
    bar.high >= Math.max(bar.open, bar.close, bar.low) &&
    bar.low <= Math.min(bar.open, bar.close, bar.high)
  ).sort((a, b) => a.time - b.time);

  const unique = [];
  for (const bar of bars) {
    if (unique.length && unique[unique.length - 1].time === bar.time) unique[unique.length - 1] = bar;
    else unique.push(bar);
  }
  return unique;
}

function resampleBars(bars, targetMs, sourceMs) {
  const groups = new Map();
  for (const bar of bars) {
    const bucket = Math.floor(bar.time / targetMs) * targetMs;
    if (!groups.has(bucket)) groups.set(bucket, []);
    groups.get(bucket).push(bar);
  }
  return [...groups.entries()].sort((a, b) => a[0] - b[0]).flatMap(([time, items]) => {
    items.sort((a, b) => a.time - b.time);
    const expected = targetMs / sourceMs;
    if (!Number.isInteger(expected) || items.length !== expected) return [];
    for (let i = 1; i < items.length; i++) {
      if (items[i].time - items[i - 1].time !== sourceMs) return [];
    }
    return [{
      time,
      open: items[0].open,
      high: Math.max(...items.map(item => item.high)),
      low: Math.min(...items.map(item => item.low)),
      close: items[items.length - 1].close,
      isOpen: false
    }];
  });
}

async function fetchXausMarketReference({ fetchImpl = fetch, now = Date.now } = {}) {
  const timestamp = now();
  const spotPromise = requestJson("/spot", { compact: 1 }, fetchImpl);
  const chartEntries = Object.entries(CHART_REQUESTS);
  const chartPromises = chartEntries.map(async ([timeframe, config]) => {
    const payload = await requestJson("/chart", {
      symbol: "xau",
      range: config.range,
      interval: config.interval
    }, fetchImpl);
    const bars = normalizeChartPoints(payload, config.durationMs, timestamp);
    return [timeframe, {
      ok: bars.length >= 30,
      bars,
      count: bars.length,
      dataState: payload.data_state || null,
      updatedAt: payload.updated_at || null,
      source: "XAUS chart · XAU/USD",
      error: bars.length >= 30 ? null : "Historique insuffisant ou bougies incomplètes."
    }];
  });

  const [spotResult, ...chartResults] = await Promise.allSettled([spotPromise, ...chartPromises]);
  let quote = null;
  let quoteError = null;
  if (spotResult.status === "fulfilled") {
    const payload = spotResult.value;
    const mid = Number(payload.spot_usd_oz);
    const ageSeconds = readAgeSeconds(payload, timestamp);
    const updatedAt = Date.parse(payload.updated_at || "");
    const responseAgeSeconds = Number.isFinite(updatedAt) ? (timestamp - updatedAt) / 1000 : null;
    if (!Number.isFinite(mid) || mid <= 0) {
      quoteError = "XAUS spot : prix XAU/USD absent ou invalide.";
    } else if (ageSeconds === null || ageSeconds > MAX_SPOT_AGE_SECONDS ||
      (responseAgeSeconds !== null && (responseAgeSeconds < 0 || responseAgeSeconds > MAX_SPOT_AGE_SECONDS))) {
      quoteError = "XAUS spot : cotation trop ancienne ou horodatage non fiable.";
    } else {
      quote = {
        mid,
        bid: null,
        ask: null,
        spread: null,
        timestamp: payload.price_as_of || payload.data_state?.as_of || null,
        quoteAgeSeconds: Number(ageSeconds.toFixed(1)),
        source: "XAUS · XAU/USD spot",
        quoteType: "INDICATIVE_MID",
        tradable: false,
        fresh: payload.data_state?.status === "fresh" && payload.stale !== true,
        dataState: payload.data_state || null
      };
    }
  } else {
    quoteError = String(spotResult.reason?.message || spotResult.reason);
  }

  const timeframes = {};
  for (let i = 0; i < chartEntries.length; i++) {
    const timeframe = chartEntries[i][0];
    const result = chartResults[i];
    timeframes[timeframe] = result.status === "fulfilled"
      ? result.value[1]
      : { ok: false, bars: [], count: 0, dataState: null, updatedAt: null, source: "XAUS chart · XAU/USD", error: String(result.reason?.message || result.reason) };
  }

  timeframes.M15 = {
    ok: false, bars: [], count: 0, source: "XAUS chart · XAU/USD (M5 agrégé)",
    error: "Historique M5 indisponible."
  };
  timeframes.M30 = {
    ok: false, bars: [], count: 0, source: "XAUS chart · XAU/USD (M5 agrégé)",
    error: "Historique M5 indisponible."
  };
  timeframes.H4 = {
    ok: false, bars: [], count: 0, source: "XAUS chart · XAU/USD (H1 agrégé)",
    error: "Historique H1 indisponible."
  };
  if (timeframes.M5.ok) {
    const m15 = resampleBars(timeframes.M5.bars, 900_000, 300_000);
    const m30 = resampleBars(timeframes.M5.bars, 1_800_000, 300_000);
    timeframes.M15 = { ...timeframes.M15, ok: m15.length >= 30, bars: m15, count: m15.length, error: m15.length >= 30 ? null : "Historique M5 insuffisant pour agréger M15." };
    timeframes.M30 = { ...timeframes.M30, ok: m30.length >= 30, bars: m30, count: m30.length, error: m30.length >= 30 ? null : "Historique M5 insuffisant pour agréger M30." };
  }
  if (timeframes.H1.ok) {
    const h4 = resampleBars(timeframes.H1.bars, 14_400_000, 3_600_000);
    timeframes.H4 = { ...timeframes.H4, ok: h4.length >= 30, bars: h4, count: h4.length, error: h4.length >= 30 ? null : "Historique H1 insuffisant pour agréger H4." };
  }

  const availableTimeframes = Object.keys(timeframes).filter(key => timeframes[key].ok);
  return {
    ok: Boolean(quote) && availableTimeframes.length >= 3,
    instrument: "XAUUSD",
    displaySymbol: "XAU/USD",
    generatedAt: new Date(timestamp).toISOString(),
    provider: "XAUS",
    quote,
    quoteError,
    quotePolicy: "Cours spot indicatif mid-market uniquement : aucun bid/ask broker, spread, ni prix exécutable. Ne valide jamais un signal d'entrée.",
    timeframes,
    availableTimeframes,
    execution: "LECTURE SEULE · AUCUN ORDRE RÉEL",
    liveTrading: false
  };
}

export { fetchXausMarketReference, normalizeChartPoints, resampleBars };
