-- Add a true 24-hour outcome horizon while preserving all existing forecast history.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS market_vision_horizon_outcomes_v2 (
  id TEXT PRIMARY KEY,
  forecast_id TEXT NOT NULL REFERENCES market_vision_forecasts(forecast_id) ON DELETE CASCADE,
  horizon_minutes INTEGER NOT NULL CHECK (horizon_minutes IN (15,60,240,1440)),
  target_time_ms INTEGER NOT NULL,
  observed_time_ms INTEGER NOT NULL,
  observed_price REAL NOT NULL,
  actual_direction TEXT NOT NULL CHECK (actual_direction IN ('HAUSSIER','BAISSIER','NEUTRE')),
  predicted_direction TEXT NOT NULL CHECK (predicted_direction IN ('HAUSSIER','BAISSIER','NEUTRE')),
  direction_correct INTEGER NOT NULL CHECK (direction_correct IN (0,1)),
  absolute_move REAL NOT NULL,
  scenario_results_json TEXT NOT NULL DEFAULT '[]',
  evaluated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE(forecast_id, horizon_minutes)
);

CREATE INDEX IF NOT EXISTS idx_market_vision_horizon_outcomes_v2_horizon
  ON market_vision_horizon_outcomes_v2(horizon_minutes, evaluated_at DESC);

INSERT OR IGNORE INTO market_vision_horizon_outcomes_v2
  (id,forecast_id,horizon_minutes,target_time_ms,observed_time_ms,observed_price,
   actual_direction,predicted_direction,direction_correct,absolute_move,scenario_results_json,evaluated_at)
SELECT id,forecast_id,horizon_minutes,target_time_ms,observed_time_ms,observed_price,
       actual_direction,predicted_direction,direction_correct,absolute_move,scenario_results_json,evaluated_at
FROM market_vision_horizon_outcomes;

CREATE TABLE IF NOT EXISTS market_vision_agent_outcomes_v2 (
  id TEXT PRIMARY KEY,
  forecast_id TEXT NOT NULL REFERENCES market_vision_forecasts(forecast_id) ON DELETE CASCADE,
  agent_name TEXT NOT NULL,
  horizon_minutes INTEGER NOT NULL CHECK (horizon_minutes IN (15,60,240,1440)),
  agent_direction TEXT NOT NULL CHECK (agent_direction IN ('HAUSSIER','BAISSIER')),
  agent_score INTEGER NOT NULL,
  actual_direction TEXT NOT NULL CHECK (actual_direction IN ('HAUSSIER','BAISSIER','NEUTRE')),
  direction_correct INTEGER NOT NULL CHECK (direction_correct IN (0,1)),
  observed_time_ms INTEGER NOT NULL,
  evaluated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE(forecast_id, agent_name, horizon_minutes)
);

CREATE INDEX IF NOT EXISTS idx_market_vision_agent_outcomes_v2_lookup
  ON market_vision_agent_outcomes_v2(agent_name, horizon_minutes, evaluated_at DESC);

INSERT OR IGNORE INTO market_vision_agent_outcomes_v2
  (id,forecast_id,agent_name,horizon_minutes,agent_direction,agent_score,
   actual_direction,direction_correct,observed_time_ms,evaluated_at)
SELECT id,forecast_id,agent_name,horizon_minutes,agent_direction,agent_score,
       actual_direction,direction_correct,observed_time_ms,evaluated_at
FROM market_vision_agent_outcomes;
