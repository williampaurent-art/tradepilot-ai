-- Per-agent directional forecast evaluation, separate from trade PnL.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS market_vision_agent_snapshots (
  forecast_id TEXT PRIMARY KEY REFERENCES market_vision_forecasts(forecast_id) ON DELETE CASCADE,
  votes_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS market_vision_agent_outcomes (
  id TEXT PRIMARY KEY,
  forecast_id TEXT NOT NULL REFERENCES market_vision_forecasts(forecast_id) ON DELETE CASCADE,
  agent_name TEXT NOT NULL,
  horizon_minutes INTEGER NOT NULL CHECK (horizon_minutes IN (15,60,240)),
  agent_direction TEXT NOT NULL CHECK (agent_direction IN ('HAUSSIER','BAISSIER')),
  agent_score INTEGER NOT NULL,
  actual_direction TEXT NOT NULL CHECK (actual_direction IN ('HAUSSIER','BAISSIER','NEUTRE')),
  direction_correct INTEGER NOT NULL CHECK (direction_correct IN (0,1)),
  observed_time_ms INTEGER NOT NULL,
  evaluated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE(forecast_id, agent_name, horizon_minutes)
);

CREATE INDEX IF NOT EXISTS idx_market_vision_agent_outcomes_lookup
  ON market_vision_agent_outcomes(agent_name, horizon_minutes, evaluated_at DESC);
