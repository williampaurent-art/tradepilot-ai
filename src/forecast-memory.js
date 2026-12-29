/**
 * Durable evaluation memory for Daily Market Vision.
 * Evaluates directional classifications, never trading PnL.
 */
import { buildRollingOutOfSample } from "./forecast-oos.js";

const HORIZONS = [15, 60, 240, 1440];
const TF_MS = 5 * 60 * 1000;
const H1_MS = 60 * 60 * 1000;
const MIN_PROVISIONAL_SAMPLE = 30;
const MIN_VALIDATED_SAMPLE = 100;
const MAX_PENDING_LOOKBACK_MS = 26 * 60 * 60 * 1000;
const ensuredExpirationSchemas = new WeakSet();
const lastEvaluatedM5ByDb = new WeakMap();

const FORECAST_EXPIRATIONS_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS market_vision_forecast_expirations (
    id TEXT PRIMARY KEY,
    forecast_id TEXT NOT NULL REFERENCES market_vision_forecasts(forecast_id) ON DELETE CASCADE,
    horizon_minutes INTEGER NOT NULL CHECK (horizon_minutes IN (15,60,240,1440)),
    reason TEXT NOT NULL CHECK (reason IN ('OBSERVATION_WINDOW_MISSED')),
    expired_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    UNIQUE(forecast_id, horizon_minutes)
  )
`;
async function ensureForecastExpirationSchema(db) {
  if (ensuredExpirationSchemas.has(db)) return;
  // Idempotent runtime bootstrap protects deployments where the D1 migration
  // has not yet been applied. Run it once per D1 binding instance, not on every analysis.
  await db.prepare(FORECAST_EXPIRATIONS_TABLE_SQL).bind().run();
  await db.prepare(`
    CREATE INDEX IF NOT EXISTS idx_market_vision_forecast_expirations_lookup
    ON market_vision_forecast_expirations(forecast_id, horizon_minutes)
  `).bind().run();
  ensuredExpirationSchemas.add(db);
}
function reliabilityLevel(sample) {
  if (sample >= MIN_VALIDATED_SAMPLE) return "VALIDATION_STATISTIQUE";
  if (sample >= MIN_PROVISIONAL_SAMPLE) return "TENDANCE_PROVISOIRE";
  return "ECHANTILLON_INSUFFISANT";
}
function reliabilityLabel(sample) {
  if (sample >= MIN_VALIDATED_SAMPLE) return "Échantillon exploitable (100+)";
  if (sample >= MIN_PROVISIONAL_SAMPLE) return "Tendance provisoire (30–99)";
  return "Données insuffisantes (<30)";
}

const SCENARIO_SCORE_BANDS = [
  { min:0, max:49, label:"0–49" },
  { min:50, max:59, label:"50–59" },
  { min:60, max:69, label:"60–69" },
  { min:70, max:79, label:"70–79" },
  { min:80, max:89, label:"80–89" },
  { min:90, max:100, label:"90–100" }
];

function wilsonInterval(successes, total) {
  if (!total) return null;
  const z=1.96, p=successes/total, z2=z*z;
  const denominator=1+z2/total;
  const center=(p+z2/(2*total))/denominator;
  const margin=z*Math.sqrt((p*(1-p)/total)+z2/(4*total*total))/denominator;
  return { low:Number((Math.max(0,center-margin)*100).toFixed(1)),
    high:Number((Math.min(1,center+margin)*100).toFixed(1)), confidence:0.95, method:"Wilson" };
}

/**
 * Retrospective reliability of heuristic scenario-score bands.
 * These are observed historical hit rates, never live probabilities.
 */
export function buildScenarioScoreCalibration(rows=[]) {
  const groups=new Map();
  for (const row of rows) {
    const horizon=Number(row.horizon_minutes);
    const direction=row.predicted_direction;
    if (![15,60,240,1440].includes(horizon) ||
        !["HAUSSIER","BAISSIER","NEUTRE"].includes(direction) ||
        !["HAUSSIER","BAISSIER","NEUTRE"].includes(row.actual_direction)) continue;
    let scenarios=[];
    try { scenarios=JSON.parse(row.scenarios_json||"[]"); } catch {}
    if (!Array.isArray(scenarios)) continue;
    const scenario=scenarios.find(item=>item?.direction===direction);
    const score=Number(scenario?.score);
    if (!Number.isFinite(score) || score<0 || score>100) continue;
    const band=SCENARIO_SCORE_BANDS.find(item=>score>=item.min&&score<=item.max);
    if (!band) continue;
    const key=horizon+":"+band.label;
    if (!groups.has(key)) groups.set(key,{horizonMinutes:horizon,scoreBand:band.label,
      observations:0,correct:0});
    const group=groups.get(key);
    group.observations++;
    if (row.actual_direction===direction) group.correct++;
  }
  const output={};
  for (const horizon of [15,60,240,1440]) {
    output[String(horizon)]=SCENARIO_SCORE_BANDS.map(band=>{
      const group=groups.get(horizon+":"+band.label)||{
        horizonMinutes:horizon,scoreBand:band.label,observations:0,correct:0
      };
      const rate=group.observations?group.correct/group.observations:null;
      return {...group,observedAccuracy:rate===null?null:Number((rate*100).toFixed(1)),
        confidence95:wilsonInterval(group.correct,group.observations),
        reliabilityLevel:reliabilityLevel(group.observations),
        usableForCalibration:group.observations>=MIN_VALIDATED_SAMPLE};
    });
  }
  return {method:"Rétrospective par tranche du score heuristique enregistré au moment de la prévision. Taux observé et intervalle de Wilson à 95 %, calculés séparément par actif et horizon. Ce ne sont pas des probabilités garanties et ils ne modifient pas les scores live.",
    minimumProvisionalSample:MIN_PROVISIONAL_SAMPLE,minimumValidatedSample:MIN_VALIDATED_SAMPLE,
    horizons:output};
}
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
  return ["HAUSSIER","BAISSIER"].includes(top.direction) ? top.direction : "NEUTRE";
}
function movementThreshold(candles) {
  const recent = (Array.isArray(candles) ? candles.slice(-14) : [])
    .filter(x => finite(x.high) && finite(x.low) && x.high >= x.low);
  if (!recent.length) return 0.15;
  const avgRange = recent.reduce((s,x)=>s+(x.high-x.low),0)/recent.length;
  return Math.max(0.15, avgRange * 0.15);
}
function getClosedFrame(results, timeframe, intervalMs) {
  const frame = (results || []).find(x => x.timeframe === timeframe && x.ok === true && x.analysis?.dataQuality?.ok === true);
  const candles = frame?.analysis?.candles;
  if (!Array.isArray(candles) || !candles.length) return null;
  const candle = candles[candles.length - 1];
  if (!finite(candle?.time) || !finite(candle?.close) || candle.close <= 0) return null;
  return { candles, candle, closeTime: candle.time + intervalMs, intervalMs };
}
function getClosedM5(results) {
  return getClosedFrame(results, "M5", TF_MS);
}

function directionalAgentVotes(forecast) {
  if (!forecast || forecast.status === "OBSERVATION_SEULEMENT" || !Array.isArray(forecast.agents)) return [];
  return forecast.agents.filter(agent => agent?.available === true && finite(agent.score) && agent.score !== 0)
    .map(agent => ({
      name: String(agent.name || "AGENT_INCONNU"),
      direction: agent.score > 0 ? "HAUSSIER" : "BAISSIER",
      score: Math.round(agent.score),
      evidence: Array.isArray(agent.evidence) ? agent.evidence.slice(0, 4) : []
    }));
}

async function recordForecast(db, vision, results, instrument="XAUUSD", m5Forecast=null) {
  const m5 = getClosedM5(results);
  const validStatuses = ["SCENARIO_PROVISOIRE","SCENARIO_A_CONSTRUIRE"];
  if (!m5 || !validStatuses.includes(vision?.status)) {
    return { recorded:false, reason:"FORECAST_OR_CLOSED_M5_UNAVAILABLE" };
  }
  const predicted = expectedDirection(vision.scenarios);
  const agentVotes = directionalAgentVotes(m5Forecast);
  const forecastId = instrument + ":" + String(m5.closeTime) + ":" + String(vision.version || "v1") + ":" + String(m5Forecast?.version || "agents-v1");
  const threshold = movementThreshold(m5.candles);
  const result = await db.prepare(`
    INSERT OR IGNORE INTO market_vision_forecasts
      (forecast_id,instrument,model_version,anchor_time_ms,anchor_price,neutral_threshold,predicted_direction,scenarios_json,vision_status)
    VALUES (?,?,?,?,?,?,?,?,?)
  `).bind(
    forecastId, instrument, String(vision.version || "unknown"), m5.closeTime,
    m5.candle.close, threshold, predicted, JSON.stringify(vision.scenarios || []), vision.status
  ).run();
  if (agentVotes.length) {
    await db.prepare(`INSERT OR IGNORE INTO market_vision_agent_snapshots (forecast_id,votes_json) VALUES (?,?)`)
      .bind(forecastId, JSON.stringify(agentVotes)).run();
  }
  return { recorded:Number(result?.meta?.changes || 0)>0, forecastId, agentVotesRecorded:agentVotes.length,
    anchorTime:new Date(m5.closeTime).toISOString(), predictedDirection:predicted };
}

async function evaluateMaturedForecasts(db, results, instrument="XAUUSD") {
  const m5 = getClosedM5(results);
  if (!m5) return { evaluated:0, reason:"CLOSED_M5_UNAVAILABLE" };
  const pending = await db.prepare(`
    SELECT f.forecast_id,f.anchor_time_ms,f.anchor_price,f.neutral_threshold,f.predicted_direction,
           f.scenarios_json,a.votes_json,h.horizon_minutes
    FROM market_vision_forecasts f
    JOIN (SELECT 15 AS horizon_minutes UNION ALL SELECT 60 UNION ALL SELECT 240 UNION ALL SELECT 1440) h
    LEFT JOIN market_vision_agent_snapshots a ON a.forecast_id=f.forecast_id
    LEFT JOIN market_vision_horizon_outcomes_v2 o
      ON o.forecast_id=f.forecast_id AND o.horizon_minutes=h.horizon_minutes
    LEFT JOIN market_vision_forecast_expirations e
      ON e.forecast_id=f.forecast_id AND e.horizon_minutes=h.horizon_minutes
    WHERE o.id IS NULL AND e.id IS NULL
      AND f.anchor_time_ms < ?
      AND f.anchor_time_ms >= ?
      AND f.instrument=?
    ORDER BY f.anchor_time_ms ASC
    LIMIT 500
  `).bind(m5.closeTime, m5.closeTime - MAX_PENDING_LOOKBACK_MS, instrument).all();
  let evaluated=0, expired=0;
  for (const row of pending.results || []) {
    const horizonMinutes = Number(row.horizon_minutes);
    // M5 provides precise intraday outcomes. H1 is used for the 24-hour
    // horizon because the retained 250 M5 candles do not span a full day.
    const observationFrame = horizonMinutes >= 1440
      ? getClosedFrame(results, "H1", H1_MS)
      : m5;
    if (!observationFrame) continue;
    const targetTime = Number(row.anchor_time_ms) + horizonMinutes*60_000;
    // Accept only the first completed candle after the target, and only when
    // it is within one source-candle interval. A longer delay means the feed
    // had a gap or the scheduler missed the observation window; do not score
    // a later market state as if it were the requested horizon.
    const observed = observationFrame.candles
      .filter(c => finite(c.time) && finite(c.close) &&
        c.time + observationFrame.intervalMs >= targetTime &&
        c.time + observationFrame.intervalMs > Number(row.anchor_time_ms))
      .sort((a,b)=>a.time-b.time)[0];
    if (!observed || !finite(observed.close)) {
      // Retire an outcome only after the source has moved beyond the one-candle
      // observation window. Keep it pending while the target is still reachable.
      if (observationFrame.closeTime > targetTime + observationFrame.intervalMs) {
        await db.prepare(`
          INSERT OR IGNORE INTO market_vision_forecast_expirations
            (id,forecast_id,horizon_minutes,reason)
          VALUES (?,?,?,?)
        `).bind(
          row.forecast_id+":"+row.horizon_minutes, row.forecast_id,
          horizonMinutes, "OBSERVATION_WINDOW_MISSED"
        ).run();
        expired++;
      }
      continue;
    }
    const observedTime = observed.time + observationFrame.intervalMs;
    const observationDelayMs = observedTime - targetTime;
    if (!finite(observationDelayMs) || observationDelayMs < 0 ||
        observationDelayMs > observationFrame.intervalMs) {
      if (observationFrame.closeTime > targetTime + observationFrame.intervalMs) {
        await db.prepare(`
          INSERT OR IGNORE INTO market_vision_forecast_expirations
            (id,forecast_id,horizon_minutes,reason)
          VALUES (?,?,?,?)
        `).bind(
          row.forecast_id+":"+row.horizon_minutes, row.forecast_id,
          horizonMinutes, "OBSERVATION_WINDOW_MISSED"
        ).run();
        expired++;
      }
      continue;
    }
    const delta=observed.close-Number(row.anchor_price);
    const actual=actualDirection(delta,Number(row.neutral_threshold)||0.15);
    let scenarios=[];
    try { scenarios=JSON.parse(row.scenarios_json||"[]"); } catch {}
    const scenarioResults=scenarios.map(s=>({
      id:String(s.id||s.direction||"SCENARIO"),
      direction:["HAUSSIER","BAISSIER","NEUTRE"].includes(s.direction)?s.direction:"NEUTRE",
      score:finite(Number(s.score))?Number(s.score):null,
      correct:s.direction===actual
    }));
    await db.prepare(`
      INSERT OR IGNORE INTO market_vision_horizon_outcomes_v2
        (id,forecast_id,horizon_minutes,target_time_ms,observed_time_ms,observed_price,actual_direction,predicted_direction,direction_correct,absolute_move,scenario_results_json)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)
    `).bind(
      row.forecast_id+":"+row.horizon_minutes, row.forecast_id, Number(row.horizon_minutes),
      targetTime, observedTime, observed.close, actual, row.predicted_direction,
      actual===row.predicted_direction?1:0, Math.abs(delta), JSON.stringify(scenarioResults)
    ).run();
    let agentVotes=[];
    try { agentVotes=JSON.parse(row.votes_json||"[]"); } catch {}
    for (const vote of agentVotes) {
      if (!vote?.name || !["HAUSSIER","BAISSIER"].includes(vote.direction)) continue;
      await db.prepare(`
        INSERT OR IGNORE INTO market_vision_agent_outcomes_v2
          (id,forecast_id,agent_name,horizon_minutes,agent_direction,agent_score,actual_direction,direction_correct,observed_time_ms)
        VALUES (?,?,?,?,?,?,?,?,?)
      `).bind(
        row.forecast_id+":"+vote.name+":"+row.horizon_minutes, row.forecast_id, vote.name,
        Number(row.horizon_minutes), vote.direction, Number(vote.score)||0, actual,
        vote.direction===actual?1:0, observedTime
      ).run();
    }
    evaluated++;
  }
  return { evaluated, expired, checked:pending.results?.length || 0 };
}

export async function updateForecastMemory(env, vision, results, instrument="XAUUSD", m5Forecast=null) {
  if (!env?.DB) return { available:false, reason:"D1_BINDING_UNAVAILABLE", recorded:false, evaluated:0 };
  try {
    await ensureForecastExpirationSchema(env.DB);
    const m5 = getClosedM5(results);
    let lastByInstrument = lastEvaluatedM5ByDb.get(env.DB);
    if (!lastByInstrument) {
      lastByInstrument = new Map();
      lastEvaluatedM5ByDb.set(env.DB, lastByInstrument);
    }
    // Outcome evaluation depends on closed candles, not on every HTTP refresh.
    // Re-running it against the same M5 close only repeats the same D1 scan.
    const alreadyEvaluated = lastByInstrument.get(instrument) === m5?.closeTime;
    const evaluated = alreadyEvaluated
      ? { evaluated:0, expired:0, checked:0, skipped:"SAME_CLOSED_M5" }
      : await evaluateMaturedForecasts(env.DB,results,instrument);
    const recorded=await recordForecast(env.DB,vision,results,instrument,m5Forecast);
    if (m5 && !alreadyEvaluated) lastByInstrument.set(instrument, m5.closeTime);
    return { available:true, ...recorded, evaluated:evaluated.evaluated, expired:evaluated.expired || 0,
      evaluationSkipped:evaluated.skipped || null, pendingChecked:evaluated.checked || 0 };
  } catch (error) {
    return { available:false, reason:"FORECAST_MEMORY_STORAGE_ERROR",
      detail:String(error?.message || error), recorded:false, evaluated:0 };
  }
}

export async function readForecastPerformance(env, instrument="XAUUSD") {
  if (!env?.DB) return { ok:false, available:false, reason:"D1_BINDING_UNAVAILABLE", instrument };
  try {
    const forecasts=await env.DB.prepare(`
      SELECT COUNT(*) AS total,
             SUM(CASE WHEN predicted_direction='HAUSSIER' THEN 1 ELSE 0 END) AS bullish,
             SUM(CASE WHEN predicted_direction='BAISSIER' THEN 1 ELSE 0 END) AS bearish,
             SUM(CASE WHEN predicted_direction='NEUTRE' THEN 1 ELSE 0 END) AS neutral,
             MIN(created_at) AS first_forecast, MAX(created_at) AS last_forecast
      FROM market_vision_forecasts WHERE instrument=?
    `).bind(instrument).first();
    const outcomes=await env.DB.prepare(`
      SELECT horizon_minutes,COUNT(*) AS evaluated,
             SUM(direction_correct) AS correct,
             SUM(CASE WHEN actual_direction='HAUSSIER' THEN 1 ELSE 0 END) AS actual_bullish,
             SUM(CASE WHEN actual_direction='BAISSIER' THEN 1 ELSE 0 END) AS actual_bearish,
             SUM(CASE WHEN actual_direction='NEUTRE' THEN 1 ELSE 0 END) AS actual_neutral,
             AVG(absolute_move) AS average_absolute_move,
             MAX(evaluated_at) AS last_evaluated
      FROM market_vision_horizon_outcomes_v2 o
      JOIN market_vision_forecasts f ON f.forecast_id=o.forecast_id
      WHERE f.instrument=?
      GROUP BY horizon_minutes ORDER BY horizon_minutes
    `).bind(instrument).all();
    const agentRows=await env.DB.prepare(`
      SELECT o.agent_name,o.horizon_minutes,COUNT(*) AS evaluated,SUM(o.direction_correct) AS correct,
             AVG(o.agent_score) AS average_score,MAX(o.evaluated_at) AS last_evaluated
      FROM market_vision_agent_outcomes_v2 o
      JOIN market_vision_forecasts f ON f.forecast_id=o.forecast_id
      WHERE f.instrument=?
      GROUP BY o.agent_name,o.horizon_minutes
      ORDER BY o.agent_name,o.horizon_minutes
    `).bind(instrument).all();
    const calibrationRows=await env.DB.prepare(`
      SELECT f.scenarios_json,f.predicted_direction,o.actual_direction,o.horizon_minutes
      FROM market_vision_horizon_outcomes_v2 o
      JOIN market_vision_forecasts f ON f.forecast_id=o.forecast_id
      WHERE f.instrument=?
      ORDER BY o.evaluated_at ASC
      LIMIT 10000
    `).bind(instrument).all();
    const scenarioScoreCalibration=buildScenarioScoreCalibration(calibrationRows.results||[]);
    const rollingRows=await env.DB.prepare(`
      SELECT f.anchor_time_ms,o.horizon_minutes,o.actual_direction,o.predicted_direction,
             o.direction_correct,
             CAST(strftime('%s',o.evaluated_at) AS INTEGER)*1000 AS evaluated_at_ms
      FROM market_vision_horizon_outcomes_v2 o
      JOIN market_vision_forecasts f ON f.forecast_id=o.forecast_id
      WHERE f.instrument=?
      ORDER BY o.horizon_minutes,f.anchor_time_ms ASC
      LIMIT 5000
    `).bind(instrument).all();
    const outOfSample=buildRollingOutOfSample(rollingRows.results||[]);
    const byHorizon=Object.fromEntries((outcomes.results||[]).map(row=>[String(row.horizon_minutes),{
      horizonMinutes:Number(row.horizon_minutes),evaluated:Number(row.evaluated||0),
      correct:Number(row.correct||0),
      directionalAccuracy:row.evaluated?Number((Number(row.correct||0)/Number(row.evaluated)*100).toFixed(1)):null,
      baseline:{
        alwaysNeutralAccuracy:row.evaluated?Number((Number(row.actual_neutral||0)/Number(row.evaluated)*100).toFixed(1)):null,
        hindsightMajorityAccuracy:row.evaluated?Number((Math.max(Number(row.actual_bullish||0),Number(row.actual_bearish||0),Number(row.actual_neutral||0))/Number(row.evaluated)*100).toFixed(1)):null,
        bullishActual:Number(row.actual_bullish||0),bearishActual:Number(row.actual_bearish||0),neutralActual:Number(row.actual_neutral||0),
        sampleSize:Number(row.evaluated||0),
        interpretation:"Références calculées sur les mêmes résultats réalisés. La majorité a posteriori est une borne descriptive avec connaissance du futur, pas une stratégie prédictive exploitable."
      },
      skillVsAlwaysNeutral:row.evaluated?Number(((Number(row.correct||0)-Number(row.actual_neutral||0))/Number(row.evaluated)*100).toFixed(1)):null,
      skillVsHindsightMajority:row.evaluated?Number(((Number(row.correct||0)-Math.max(Number(row.actual_bullish||0),Number(row.actual_bearish||0),Number(row.actual_neutral||0)))/Number(row.evaluated)*100).toFixed(1)):null,
      averageAbsoluteMove:row.average_absolute_move===null?null:Number(Number(row.average_absolute_move).toFixed(3)),
      lastEvaluated:row.last_evaluated||null,
      reliabilityLevel:reliabilityLevel(Number(row.evaluated||0)),
      reliabilityLabel:reliabilityLabel(Number(row.evaluated||0))
    }]));
    return {
      ok:true,available:true,instrument,
      forecasts:{total:Number(forecasts?.total||0),bullish:Number(forecasts?.bullish||0),
        bearish:Number(forecasts?.bearish||0),neutral:Number(forecasts?.neutral||0),
        firstForecast:forecasts?.first_forecast||null,lastForecast:forecasts?.last_forecast||null},
      outOfSample,
      scenarioScoreCalibration,
      outOfSampleMethodology:"Validation rolling-origin stricte par horizon. Pour chaque prévision, la référence est calculée uniquement avec les résultats dont evaluated_at précède son ancrage ; au moins 30 observations antérieures arrivées à maturité sont exigées. Une observation par bloc temporel de la durée de l'horizon. Les premières observations servent à l'historique et ne sont pas évaluées.",
      horizons:Object.fromEntries(HORIZONS.map(h=>[String(h),byHorizon[String(h)]||
        {horizonMinutes:h,evaluated:0,correct:0,directionalAccuracy:null,
          baseline:{alwaysNeutralAccuracy:null,hindsightMajorityAccuracy:null,bullishActual:0,bearishActual:0,neutralActual:0,sampleSize:0,
            interpretation:"Références calculées sur les mêmes résultats réalisés ; échantillon vide."},
          skillVsAlwaysNeutral:null,skillVsHindsightMajority:null,averageAbsoluteMove:null,lastEvaluated:null,
          reliabilityLevel:"ECHANTILLON_INSUFFISANT",reliabilityLabel:reliabilityLabel(0)}])),
      learningStatus:{minimumProvisionalSample:MIN_PROVISIONAL_SAMPLE,minimumValidatedSample:MIN_VALIDATED_SAMPLE,
        validatedHorizons:Object.values(byHorizon).filter(row=>Number(row.evaluated||0)>=MIN_VALIDATED_SAMPLE).length,
        provisionalHorizons:Object.values(byHorizon).filter(row=>Number(row.evaluated||0)>=MIN_PROVISIONAL_SAMPLE&&Number(row.evaluated||0)<MIN_VALIDATED_SAMPLE).length,
        warning:"Aucun seuil ne garantit un avantage de trading. Une validation statistique exige des données représentatives, stables et hors échantillon."},
      agentPerformance:(agentRows.results||[]).map(row=>({
        agent:row.agent_name,horizonMinutes:Number(row.horizon_minutes),evaluated:Number(row.evaluated||0),
        correct:Number(row.correct||0),directionalAccuracy:row.evaluated?Number((Number(row.correct||0)/Number(row.evaluated)*100).toFixed(1)):null,
        averageScore:row.average_score===null?null:Number(Number(row.average_score).toFixed(1)),
        lastEvaluated:row.last_evaluated||null,
        reliabilityLevel:reliabilityLevel(Number(row.evaluated||0)),
        reliabilityLabel:reliabilityLabel(Number(row.evaluated||0))
      })),
      methodology:"Direction mesurée depuis la clôture M5 de référence jusqu'à la première clôture M5 disponible après 15 min, 1 h et 4 h ; le résultat 24 h utilise la première clôture H1 disponible après l'horizon. Zone neutre dynamique liée à l'amplitude M5. Les trois scénarios sont aussi comparés individuellement. Exactitude directionnelle uniquement, pas un rendement ni un taux de trades gagnants.",
      benchmarkMethodology:"Pour chaque horizon, Oracle est comparé sur exactement les mêmes observations à une référence toujours neutre et à la classe réelle majoritaire a posteriori. La seconde est uniquement descriptive et utilise la distribution future de l'échantillon : elle ne constitue pas un modèle prédictif déployable. Les écarts sont exprimés en points de pourcentage ; petits échantillons non concluants.",
      agentMethodology:"Chaque agent directionnel est évalué séparément uniquement lorsqu’il émet un vote disponible et non neutre. Les agents de volatilité et de contrôle ne sont pas notés comme des prévisionnistes directionnels. Les résultats restent indicatifs et dépendent de la qualité des données.",
      note:"Les horizons 15 min, 1 h, 4 h et 24 h sont évalués séparément. L'horizon 24 h est observé sur bougies H1. Moins de 30 observations : insuffisant ; 30 à 99 : tendance provisoire ; 100 ou plus : base statistique plus exploitable, jamais une garantie. Les seuils ne remplacent pas une validation hors échantillon."
    };
  } catch (error) {
    return { ok:false,available:false,instrument,reason:"FORECAST_MEMORY_SCHEMA_OR_QUERY_ERROR",
      detail:String(error?.message||error),migrationRequired:"migrations/0011_forecast_expiration_lifecycle.sql" };
  }
}


/**
 * Build a per-instrument rolling reliability profile for M5 agent weighting.
 * Only matured, historical outcomes are used. Fewer than 30 observations never
 * changes a live score; no cross-instrument pooling is allowed.
 */
export async function readForecastLearningProfile(env, instrument="XAUUSD") {
  if (!env?.DB) return { available:false, instrument, reason:"D1_BINDING_UNAVAILABLE", agents:[] };
  try {
    const rows = await env.DB.prepare(`
      SELECT agent_name,horizon_minutes,COUNT(*) AS evaluated,
             SUM(direction_correct) AS correct
      FROM (
        SELECT bucketed.*,
               ROW_NUMBER() OVER (
                 PARTITION BY agent_name,horizon_minutes
                 ORDER BY evaluated_at DESC,forecast_id DESC
               ) AS rn
        FROM (
          SELECT ranked.*,
                 ROW_NUMBER() OVER (
                   PARTITION BY agent_name,horizon_minutes,sample_bucket
                   ORDER BY evaluated_at DESC,forecast_id DESC
                 ) AS bucket_rank
          FROM (
            SELECT o.agent_name,o.horizon_minutes,o.direction_correct,o.evaluated_at,o.forecast_id,
                   CAST(f.anchor_time_ms / (o.horizon_minutes * 60000) AS INTEGER) AS sample_bucket
            FROM market_vision_agent_outcomes_v2 o
            JOIN market_vision_forecasts f ON f.forecast_id=o.forecast_id
            WHERE f.instrument=? AND o.horizon_minutes>0
          ) ranked
        ) bucketed
        WHERE bucket_rank=1
      )
      WHERE rn<=200
      GROUP BY agent_name,horizon_minutes
    `).bind(instrument).all();
    const agents=(rows.results||[]).map(row=>{
      const evaluated=Number(row.evaluated||0);
      const correct=Number(row.correct||0);
      const accuracy=evaluated?correct/evaluated:null;
      // Ten neutral pseudo-observations shrink small samples toward 50%.
      const smoothedAccuracy=evaluated?(correct+5)/(evaluated+10):null;
      const eligible=evaluated>=MIN_PROVISIONAL_SAMPLE && finite(smoothedAccuracy);
      const weight=eligible?Math.max(0.75,Math.min(1.15,1+(smoothedAccuracy-0.5))):1;
      return {
        name:String(row.agent_name),horizonMinutes:Number(row.horizon_minutes),
        evaluated,accuracy:accuracy===null?null:Number((accuracy*100).toFixed(1)),
        smoothedAccuracy:smoothedAccuracy===null?null:Number((smoothedAccuracy*100).toFixed(1)),
        weight:Number(weight.toFixed(3)),eligible,
        reliabilityLevel:reliabilityLevel(evaluated),
        reliabilityLabel:reliabilityLabel(evaluated)
      };
    });
    return {available:true,instrument,sampleWindow:200,minimumSamples:MIN_PROVISIONAL_SAMPLE,
      sampling:"Un seul résultat par agent et par bloc temporel de la durée de l'horizon ; échantillons non chevauchants.",
      smoothing:"Lissage bayésien simple avec 10 pseudo-observations neutres à 50 % ; pondération bornée entre 0,75 et 1,15.",
      agents};
  } catch(error) {
    return {available:false,instrument,reason:"LEARNING_PROFILE_QUERY_ERROR",
      detail:String(error?.message||error),agents:[]};
  }
}
