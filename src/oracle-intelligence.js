/**
 * Oracle Intelligence Layer.
 * Adds an explicit candle clock and a multi-source reversal watch.
 * Scores are evidence rankings, never probabilities or entry instructions.
 */
const finite = value => typeof value === "number" && Number.isFinite(value);
const clamp = (value, min=0, max=100) => Math.max(min, Math.min(max, value));
const INTERVALS = { M1:60_000, M5:300_000, M15:900_000, H1:3_600_000, H4:14_400_000, D1:86_400_000 };

function frameOf(results, timeframe) {
  const row = (results || []).find(item => item.timeframe === timeframe);
  return row?.ok === true && row.analysis?.dataQuality?.ok === true ? row.analysis : null;
}
function asMs(value) {
  if (finite(value)) return value < 1e12 ? value * 1000 : value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}
function fmtIso(value) {
  return finite(value) ? new Date(value).toISOString() : null;
}
function candleClock(analysis, timeframe, now) {
  const interval = INTERVALS[timeframe];
  const candles = analysis?.candles || [];
  const last = candles.length ? candles[candles.length - 1] : null;
  const lastOpen = asMs(last?.time);
  const alignmentOffset = lastOpen === null ? 0 : ((lastOpen % interval) + interval) % interval;
  const currentOpen = Math.floor((now - alignmentOffset) / interval) * interval + alignmentOffset;
  const currentClose = currentOpen + interval;
  const nextOpen = currentClose;
  const nextClose = nextOpen + interval;
  const lastClose = lastOpen === null ? null : lastOpen + interval;
  const sourceAligned = lastOpen !== null;
  const sourceAgeMs = lastClose === null ? null : Math.max(0, now - lastClose);
  return {
    timeframe,
    intervalMs: interval,
    lastClosed: lastOpen === null ? null : {
      openTime: fmtIso(lastOpen), closeTime: fmtIso(lastClose),
      openTimeMs: lastOpen, closeTimeMs: lastClose,
      close: finite(last?.close) ? last.close : null
    },
    current: { openTime: fmtIso(currentOpen), closeTime: fmtIso(currentClose), openTimeMs: currentOpen, closeTimeMs: currentClose },
    next: { openTime: fmtIso(nextOpen), closeTime: fmtIso(nextClose), openTimeMs: nextOpen, closeTimeMs: nextClose },
    sourceAgeMs,
    sourceAligned,
    alignmentOffsetMs: lastOpen === null ? null : alignmentOffset,
    alignmentBasis: lastOpen === null ? "INDISPONIBLE" : "DERIVE_DE_L_HORODATAGE_SOURCE",
    available: !!last && lastOpen !== null && finite(last?.close)
  };
}
function addEvidence(bucket, direction, points, source, text) {
  if (!["HAUSSIER", "BAISSIER"].includes(direction)) return;
  bucket[direction].score += points;
  bucket[direction].evidence.push({ source, points, text });
}
function reversalRadar(results, quote, marketOpen) {
  const bucket = {
    HAUSSIER: { score: 0, evidence: [] },
    BAISSIER: { score: 0, evidence: [] }
  };
  const timeframes = ["M1", "M5", "M15"];
  for (const timeframe of timeframes) {
    const a = frameOf(results, timeframe);
    if (!a) continue;
    const reversal = a.reversalSignals || {};
    const structure = a.structure || {};
    if (reversal.direction && reversal.stage) {
      const strong = /RETOURNEMENT|CONFIRM|REINTEGRATION/i.test(String(reversal.stage));
      addEvidence(bucket, reversal.direction, strong ? 20 : 10, timeframe + " reversal", timeframe + " : " + String(reversal.stage));
    }
    const choch = String(structure.choch || "");
    if (/CHOCH_HAUSSIER/i.test(choch)) addEvidence(bucket, "HAUSSIER", 18, timeframe + " structure", timeframe + " : CHOCH haussier");
    if (/CHOCH_BAISSIER/i.test(choch)) addEvidence(bucket, "BAISSIER", 18, timeframe + " structure", timeframe + " : CHOCH baissier");
    if (structure.bullishDivergence === true) addEvidence(bucket, "HAUSSIER", 12, timeframe + " divergence", timeframe + " : divergence haussière");
    if (structure.bearishDivergence === true) addEvidence(bucket, "BAISSIER", 12, timeframe + " divergence", timeframe + " : divergence baissière");
    const sweep = String(a.liquidity?.sweep || "");
    if (/LOW|BAS|SELL.SIDE/i.test(sweep)) addEvidence(bucket, "HAUSSIER", 10, timeframe + " liquidity", timeframe + " : balayage des plus bas");
    if (/HIGH|HAUT|BUY.SIDE/i.test(sweep)) addEvidence(bucket, "BAISSIER", 10, timeframe + " liquidity", timeframe + " : balayage des plus hauts");
    const last = a.candles?.at(-1);
    if (last && [last.open,last.high,last.low,last.close].every(finite)) {
      const range = last.high - last.low;
      if (range > 0) {
        const lowerWick = Math.min(last.open,last.close) - last.low;
        const upperWick = last.high - Math.max(last.open,last.close);
        if (lowerWick / range >= 0.55) addEvidence(bucket, "HAUSSIER", 8, timeframe + " candle", timeframe + " : mèche basse de rejet");
        if (upperWick / range >= 0.55) addEvidence(bucket, "BAISSIER", 8, timeframe + " candle", timeframe + " : mèche haute de rejet");
      }
    }
  }
  for (const direction of ["HAUSSIER","BAISSIER"]) {
    // Signal families on one timeframe reuse the same candles and are not
    // independent confirmations. Cap their combined contribution per horizon.
    const byTimeframe = new Map();
    for (const item of bucket[direction].evidence) {
      const timeframe = item.source.split(" ")[0];
      byTimeframe.set(timeframe, (byTimeframe.get(timeframe) || 0) + item.points);
    }
    const unique = new Set(byTimeframe.keys());
    bucket[direction].score = clamp(Math.round(
      [...byTimeframe.values()].reduce((total, points) => total + Math.min(25, points), 0)
    ));
    bucket[direction].sourceCount = unique.size;
  }
  const bull = bucket.HAUSSIER, bear = bucket.BAISSIER;
  const winner = bull.score > bear.score ? "HAUSSIER" : bear.score > bull.score ? "BAISSIER" : "NEUTRE";
  const selected = winner === "NEUTRE" ? null : bucket[winner];
  const fresh = marketOpen === true && finite(quote?.quoteAgeSeconds) && quote.quoteAgeSeconds <= 60;
  const confirmedWatch = !!selected && selected.score >= 35 && selected.evidence.length >= 2 && selected.sourceCount >= 2;
  const m5 = frameOf(results, "M5");
  const candles = m5?.candles || [];
  const recent = candles.slice(-12);
  const high = recent.length ? Math.max(...recent.map(c => c.high).filter(finite)) : null;
  const low = recent.length ? Math.min(...recent.map(c => c.low).filter(finite)) : null;
  return {
    status: !fresh ? "OBSERVATION_SEULEMENT" : confirmedWatch ? "CONFLUENCE_A_SURVEILLER" : selected ? "SIGNES_ISOLES" : "AUCUN_SIGNE_CONVERGENT",
    direction: confirmedWatch ? winner : "NEUTRE",
    watchDirection: winner,
    evidenceScore: selected ? selected.score : Math.max(bull.score, bear.score),
    bullishScore: bull.score,
    bearishScore: bear.score,
    independentSources: selected ? selected.sourceCount : 0,
    evidence: selected ? selected.evidence.slice(0, 6) : [],
    confirmation: confirmedWatch && winner === "HAUSSIER" && finite(high)
      ? "Attendre une clôture M5 au-dessus du sommet récent " + high
      : confirmedWatch && winner === "BAISSIER" && finite(low)
        ? "Attendre une clôture M5 sous le creux récent " + low
        : "Aucune confirmation multi-source : attendre une nouvelle clôture M5/M15",
    invalidation: confirmedWatch && winner === "HAUSSIER" && finite(low)
      ? "Réévaluer si une clôture M5 repasse sous " + low
      : confirmedWatch && winner === "BAISSIER" && finite(high)
        ? "Réévaluer si une clôture M5 repasse au-dessus de " + high
        : "Non définie : confluence insuffisante",
    note: "Radar de retournement précoce. Une confluence détectée n'est ni une entrée ni une probabilité de réussite.",
    quoteFresh: fresh
  };
}

export function buildOracleIntelligence({ results=[], quote=null, marketOpen=null, m5Forecast=null, oracleForecast=null, instrument="XAUUSD", now=Date.now() }={}) {
  const clocks = {};
  for (const timeframe of Object.keys(INTERVALS)) {
    clocks[timeframe] = candleClock(frameOf(results, timeframe), timeframe, now);
  }
  const m5 = clocks.M5;
  const quoteFresh = marketOpen === true && finite(quote?.quoteAgeSeconds) && quote.quoteAgeSeconds <= 60;
  const targetMatchesForecast = m5Forecast?.targetCandle?.openTime == null
    ? null
    : Number(m5Forecast.targetCandle.openTime) === m5.next.openTimeMs;
  const scenarios = (oracleForecast?.scenarios || []).map(scenario => ({
    direction: scenario.direction,
    rankScore: finite(scenario.rankScore) ? scenario.rankScore : null,
    trigger: scenario.trigger || null,
    invalidation: scenario.invalidation || null,
    targetPrice: finite(scenario.targetPrice) ? scenario.targetPrice : null,
    validationCandle: /M5/i.test(String(scenario.trigger || "")) ? m5.next : null,
    status: oracleForecast?.status === "SCENARIOS_CONDITIONNELS" ? "CONDITIONNEL" : "OBSERVATION_SEULEMENT"
  }));
  return {
    version: "oracle-intelligence-v1",
    instrument,
    generatedAt: fmtIso(now),
    timezone: "Timestamps ISO UTC; windows aligned on the source candle timestamps; interface displays the device local timezone",
    quote: { fresh: quoteFresh, ageSeconds: finite(quote?.quoteAgeSeconds) ? quote.quoteAgeSeconds : null },
    temporalTimeline: clocks,
    nextM5: {
      target: m5.next,
      current: m5.current,
      lastClosed: m5.lastClosed,
      forecastTargetMatchesClock: targetMatchesForecast,
      status: !m5.available || !quoteFresh ? "HORLOGE_NON_VALIDEE" : targetMatchesForecast === false ? "DECALAGE_HORODATAGE" : "HORODATAGE_COHERENT"
    },
    reversalRadar: reversalRadar(results, quote, marketOpen),
    scenarioWatch: scenarios,
    revisionRule: "Réévaluer à chaque clôture de la bougie concernée. Conserver les prévisions antérieures sans les réécrire.",
    execution: "SIGNALS ONLY · NO REAL ORDERS",
    liveTrading: false
  };
}
