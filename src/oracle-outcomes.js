/**
 * Resolves immutable Oracle forecasts against the first eligible completed candle.
 * This is directional forecast evaluation only; it never calculates trading PnL.
 */
const HORIZONS = [15, 60, 240, 1440];
const M5_MS = 5 * 60 * 1000;
const H1_MS = 60 * 60 * 1000;
const finite = value => typeof value === "number" && Number.isFinite(value);

function closedFrame(results, timeframe, intervalMs) {
  const frame = (results || []).find(row =>
    row.timeframe === timeframe && row.ok === true && row.analysis?.dataQuality?.ok === true
  );
  const candles = frame?.analysis?.candles;
  if (!Array.isArray(candles) || !candles.length) return null;
  return { candles, intervalMs };
}

function actualDirection(delta, threshold) {
  if (delta > threshold) return "HAUSSIER";
  if (delta < -threshold) return "BAISSIER";
  return "NEUTRE";
}

function reliability(evaluated) {
  if (evaluated >= 100) return { level:"BASE_STATISTIQUE", label:"100+ observations" };
  if (evaluated >= 30) return { level:"PROVISOIRE", label:"30–99 observations" };
  return { level:"INSUFFISANT", label:"Moins de 30 observations" };
}

export async function updateOracleOutcomeMemory(db, results, instrument="XAUUSD") {
  if (!db) return { available:false, evaluated:0, reason:"D1_BINDING_UNAVAILABLE" };
  try {
    const m5 = closedFrame(results, "M5", M5_MS);
    if (!m5) return { available:true, evaluated:0, reason:"CLOSED_M5_UNAVAILABLE" };
    const latestClose = m5.candles.reduce((max,candle) =>
      finite(candle?.time) ? Math.max(max, candle.time + M5_MS) : max, 0);
    const pending = await db.prepare(`
      SELECT s.forecast_id,s.instrument,s.model_version,s.anchor_time_ms,s.anchor_price,s.payload_json
      FROM oracle_forecast_snapshots s
      WHERE s.instrument=? AND s.status='SCENARIOS_CONDITIONNELS'
        AND s.anchor_time_ms < ?
        AND (SELECT COUNT(*) FROM oracle_forecast_outcomes o WHERE o.forecast_id=s.forecast_id) < 4
      ORDER BY s.anchor_time_ms ASC
      LIMIT 500
    `).bind(instrument, latestClose).all();

    let evaluated = 0, checked = 0;
    for (const row of pending.results || []) {
      let forecast;
      try { forecast = JSON.parse(row.payload_json || "{}"); } catch { continue; }
      const regime = ["TENDANCE","RANGE","TRANSITION","MIXTE"].includes(forecast.regimeContext?.dominant)
        ? forecast.regimeContext.dominant : "INDETERMINE";
      const predicted = ["HAUSSIER","BAISSIER","NEUTRE"].includes(forecast.dominantBias)
        ? forecast.dominantBias : "NEUTRE";
      const atr = Number(forecast.reference?.atrM5);
      const threshold = Math.max(0.15, finite(atr) && atr > 0 ? atr * 0.15 : 0.15);
      const anchorTime = Number(row.anchor_time_ms);
      const anchorPrice = Number(row.anchor_price);
      if (!finite(anchorTime) || !finite(anchorPrice) || anchorPrice <= 0) continue;

      const existingRows = await db.prepare(
        "SELECT horizon_minutes FROM oracle_forecast_outcomes WHERE forecast_id=?"
      ).bind(row.forecast_id).all();
      const existingHorizons = new Set((existingRows.results||[]).map(item=>Number(item.horizon_minutes)));
      for (const horizonMinutes of HORIZONS) {
        if (existingHorizons.has(horizonMinutes)) continue;
        const intervalMs = horizonMinutes >= 1440 ? H1_MS : M5_MS;
        const frame = horizonMinutes >= 1440 ? closedFrame(results,"H1",H1_MS) : m5;
        if (!frame) continue;
        const targetTime = anchorTime + horizonMinutes * 60_000;
        const candidates = frame.candles
          .filter(c => finite(c?.time) && finite(c?.close) &&
            c.time + intervalMs >= targetTime && c.time + intervalMs > anchorTime)
          .sort((a,b)=>a.time-b.time);
        const observed = candidates[0];
        if (!observed) continue;
        const observedTime = observed.time + intervalMs;
        const delay = observedTime - targetTime;
        // Reject delayed or gapped observations instead of scoring a later market state.
        if (!finite(delay) || delay < 0 || delay > intervalMs) continue;
        const actual = actualDirection(Number(observed.close)-anchorPrice, threshold);
        const id = row.forecast_id + ":" + horizonMinutes;
        await db.prepare(`
          INSERT OR IGNORE INTO oracle_forecast_outcomes
            (id,forecast_id,instrument,model_version,horizon_minutes,dominant_regime,
             predicted_direction,actual_direction,direction_correct,anchor_time_ms,target_time_ms,
             observed_time_ms,anchor_price,observed_price,neutral_threshold)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        `).bind(id,row.forecast_id,row.instrument,row.model_version,horizonMinutes,regime,
          predicted,actual,predicted===actual?1:0,anchorTime,targetTime,observedTime,
          anchorPrice,Number(observed.close),threshold).run();
        evaluated++;
      }
      checked++;
    }
    return { available:true, evaluated, checked };
  } catch (error) {
    return { available:false, evaluated:0, reason:"ORACLE_OUTCOME_STORAGE_ERROR", detail:String(error?.message||error) };
  }
}

export async function readOracleRegimePerformance(db, instrument="XAUUSD") {
  if (!db) return { ok:false,available:false,instrument,reason:"D1_BINDING_UNAVAILABLE" };
  try {
    const rows = await db.prepare(`
      WITH sampled AS (
        SELECT *,
          ROW_NUMBER() OVER (
            PARTITION BY model_version,horizon_minutes,
              CAST(anchor_time_ms / (horizon_minutes * 60000) AS INTEGER)
            ORDER BY anchor_time_ms ASC, forecast_id ASC
          ) AS sample_rank
        FROM oracle_forecast_outcomes
        WHERE instrument=?
      )
      SELECT model_version,horizon_minutes,dominant_regime,COUNT(*) AS evaluated,
             SUM(direction_correct) AS correct,MAX(evaluated_at) AS last_evaluated
      FROM sampled WHERE sample_rank=1
      GROUP BY model_version,horizon_minutes,dominant_regime
      ORDER BY model_version,horizon_minutes,dominant_regime
    `).bind(instrument).all();
    const groups = (rows.results||[]).map(row => {
      const evaluated=Number(row.evaluated||0), correct=Number(row.correct||0);
      const maturity=reliability(evaluated);
      return {
        modelVersion:row.model_version,horizonMinutes:Number(row.horizon_minutes),
        regime:row.dominant_regime,evaluated,correct,
        directionalAccuracy:evaluated?Number((correct/evaluated*100).toFixed(1)):null,
        reliabilityLevel:maturity.level,reliabilityLabel:maturity.label,
        lastEvaluated:row.last_evaluated||null
      };
    });
    return {
      ok:true,available:true,instrument,groups,
      samplePolicy:{provisional:30,moreUseful:100},
      methodology:"Évaluation des instantanés Oracle immuables par version de modèle, régime observé au moment de la prévision et horizon ; un seul instantané est retenu par bloc temporel de la durée de l'horizon pour limiter le chevauchement des observations. Le résultat est la direction du déplacement entre le prix d'ancrage et la première clôture M5 (15 min, 1 h, 4 h) ou H1 (24 h) admissible après l'horizon. Zone neutre liée à l'ATR M5. Exactitude directionnelle uniquement, jamais rendement ni taux de trades gagnants.",
      note:"Les groupes de moins de 30 observations sont descriptifs et insuffisants. 30–99 reste provisoire ; 100+ constitue une base plus exploitable, sans garantir un avantage de trading."
    };
  } catch(error) {
    return { ok:false,available:false,instrument,reason:"ORACLE_OUTCOME_QUERY_ERROR",detail:String(error?.message||error) };
  }
}
