/**
 * Durable evaluation memory for Daily Market Vision.
 * Scores are evaluated as directional classifications, not trading PnL.
 */
const HORIZONS = [15, 60];
const TF_MS = 5 * 60 * 1000;
const finite = n => typeof n === "number" && Number.isFinite(n);

function actualDirection(delta, threshold) {
  if (delta > threshold) return "HAUSSIER";
  if (delta < -threshold) return "BAISSIER";
  return "NEUTRE";
}
function expectedDirection(scenarios) {
  if (!Array.isArray(scenarios) || !scenarios.length) return "NEUTRE";
  const sorted = [...scenarios].sort((a,b) => Number(b.score)-Number(a.score));
  const top = sorted[0], second = sorted[1];
  if (!top || (second && Number(top.score) === Number(second.score))) return "NEUTRE";
  return top.direction === "HAUSSIER" || top.direction === "BAISSIER" ? top.direction : "NEUTRE";
}
function movementThreshold(candles) {
  const recent = (Array.isArray(candles) ? candles.slice(-14) : [])
    .filter(x => finite(x.high) && finite(x.low) && x.high >= x.low);
  if (!recent.length) return 0.15;
  const avgRange = recent.reduce((s,x)=>s+(x.high-x.low),0)/recent.length;
  return Math.max(0.15, avgRange * 0.15);
}
function getClosedM5(results) {
  const frame = (results || []).find(x => x.timeframe === "M5" && x.ok === true && x.analysis?.dataQuality?.ok === true);
  const candles = frame?.analysis?.candles;
  if (!Array.isArray(candles) || !candles.length) return null;
  const candle = candles[candles.length - 1];
  if (!finite(candle?.time) || !finite(candle?.close) || candle.close <= 0) return null;
  return { candles, candle, closeTime: candle.time + TF_MS };
}

async function recordForecast(db, vision, results, instrument="XAUUSD") {
  const m5 = getClosedM5(results);
  if (!m5 || vision?.status !== "SCENARIO_PROVISOIRE") return { recorded:false, reason:"FORECAST_OR_CLOSED_M5_UNAVAILABLE" };
  const predicted = expectedDirection(vision.scenarios);
  if (predicted === "NEUTRE") return { recorded:false, reason:"NO_DIRECTIONAL_LEADER" };
  const forecastId = instrument + ":" + String(m5.closeTime) + ":" + String(vision.version || "v1");
  const threshold = movementThreshold(m5.candles);
  const result = await db.prepare(`
    INSERT OR IGNORE INTO market_vision_forecasts
      (forecast_id,instrument,model_version,anchor_time_ms,anchor_price,neutral_threshold,predicted_direction,scenarios_json,vision_status)
    VALUES (?,?,?,?,?,?,?,?,?)
  `).bind(
    forecastId, instrument, String(vision.version || "unknown"), m5.closeTime,
    m5.candle.close, threshold, predicted, JSON.stringify(vision.scenarios || []), vision.status
  ).run();
  return { recorded:Number(result?.meta?.changes || 0)>0, forecastId, anchorTime:new Date(m5.closeTime).toISOString(), predictedDirection:predicted };
}

async function evaluateMaturedForecasts(db, results) {
  const m5 = getClosedM5(results);
  if (!m5) return { evaluated:0, reason:"CLOSED_M5_UNAVAILABLE" };
  const candles = m5.candles;
  const pending = await db.prepare(`
    SELECT f.forecast_id,f.anchor_time_ms,f.anchor_price,f.neutral_threshold,f.predicted_direction,
           o.horizon_minutes
    FROM market_vision_forecasts f
    JOIN (SELECT 15 AS horizon_minutes UNION ALL SELECT 60) h
    LEFT JOIN market_vision_outcomes o
      ON o.forecast_id=f.forecast_id AND o.horizon_minutes=h.horizon_minutes
    WHERE o.id IS NULL AND f.anchor_time_ms < ?
    ORDER BY f.anchor_time_ms ASC
    LIMIT 500
  `).bind(m5.closeTime).all();
  let evaluated=0;
  for (const row of pending.results || []) {
    const targetTime = Number(row.anchor_time_ms) + Number(row.horizon_minutes)*60_000;
    const observed = candles.find(c => finite(c.time) && c.time + TF_MS >= targetTime);
    if (!observed || !finite(observed.close) || observed.time + TF_MS <= Number(row.anchor_time_ms)) continue;
    const delta=observed.close-Number(row.anchor_price);
    const actual=actualDirection(delta,Number(row.neutral_threshold)||0.15);
    const correct=actual===row.predicted_direction ? 1 : 0;
    await db.prepare(`
      INSERT OR IGNORE INTO market_vision_outcomes
        (id,forecast_id,horizon_minutes,target_time_ms,observed_time_ms,observed_price,actual_direction,predicted_direction,direction_correct,absolute_move)
      VALUES (?,?,?,?,?,?,?,?,?,?)
    `).bind(
      row.forecast_id+":"+row.horizon_minutes, row.forecast_id, Number(row.horizon_minutes),
      targetTime, observed.time+TF_MS, observed.close, actual, row.predicted_direction,
      correct, Math.abs(delta)
    ).run();
    evaluated++;
  }
  return { evaluated, checked:pending.results?.length || 0 };
}

export async function updateForecastMemory(env, vision, results, instrument="XAUUSD") {
  if (!env?.DB) return { available:false, reason:"D1_BINDING_UNAVAILABLE", recorded:false, evaluated:0 };
  try {
    const evaluated=await evaluateMaturedForecasts(env.DB,results);
    const recorded=await recordForecast(env.DB,vision,results,instrument);
    return { available:true, ...recorded, evaluated:evaluated.evaluated };
  } catch (error) {
    return { available:false, reason:"FORECAST_MEMORY_STORAGE_ERROR", detail:String(error?.message || error), recorded:false, evaluated:0 };
  }
}

export async function readForecastPerformance(env, instrument="XAUUSD") {
  if (!env?.DB) return { ok:false, available:false, reason:"D1_BINDING_UNAVAILABLE", instrument };
  try {
    const forecasts=await env.DB.prepare(`
      SELECT COUNT(*) AS total,
             SUM(CASE WHEN predicted_direction='HAUSSIER' THEN 1 ELSE 0 END) AS bullish,
             SUM(CASE WHEN predicted_direction='BAISSIER' THEN 1 ELSE 0 END) AS bearish,
             MIN(created_at) AS first_forecast, MAX(created_at) AS last_forecast
      FROM market_vision_forecasts WHERE instrument=?
    `).bind(instrument).first();
    const outcomes=await env.DB.prepare(`
      SELECT horizon_minutes,COUNT(*) AS evaluated,
             SUM(direction_correct) AS correct,
             AVG(absolute_move) AS average_absolute_move,
             MAX(evaluated_at) AS last_evaluated
      FROM market_vision_outcomes o
      JOIN market_vision_forecasts f ON f.forecast_id=o.forecast_id
      WHERE f.instrument=?
      GROUP BY horizon_minutes ORDER BY horizon_minutes
    `).bind(instrument).all();
    const byHorizon=Object.fromEntries((outcomes.results||[]).map(row=>[String(row.horizon_minutes),{
      horizonMinutes:Number(row.horizon_minutes),evaluated:Number(row.evaluated||0),
      correct:Number(row.correct||0),
      directionalAccuracy:row.evaluated?Number((Number(row.correct||0)/Number(row.evaluated)*100).toFixed(1)):null,
      averageAbsoluteMove:row.average_absolute_move===null?null:Number(Number(row.average_absolute_move).toFixed(3)),
      lastEvaluated:row.last_evaluated||null
    }]));
    return {
      ok:true,available:true,instrument,
      forecasts:{total:Number(forecasts?.total||0),bullish:Number(forecasts?.bullish||0),bearish:Number(forecasts?.bearish||0),firstForecast:forecasts?.first_forecast||null,lastForecast:forecasts?.last_forecast||null},
      horizons:Object.fromEntries(HORIZONS.map(h=>[String(h),byHorizon[String(h)]||{horizonMinutes:h,evaluated:0,correct:0,directionalAccuracy:null,averageAbsoluteMove:null,lastEvaluated:null}])),
      methodology:"Direction mesurée entre la clôture M5 de référence et la première clôture M5 disponible après l'horizon. Zone neutre dynamique liée à l'amplitude M5. Exactitude directionnelle uniquement, pas un rendement ni un taux de trades gagnants.",
      note:"Les statistiques restent indicatives tant que l'échantillon est faible. Aucune performance passée ne garantit les résultats futurs."
    };
  } catch (error) {
    return { ok:false,available:false,instrument,reason:"FORECAST_MEMORY_SCHEMA_OR_QUERY_ERROR",detail:String(error?.message||error),migrationRequired:"migrations/0007_market_vision_memory.sql" };
  }
}
