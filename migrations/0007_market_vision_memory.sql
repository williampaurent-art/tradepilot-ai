-- Durable, auditable memory for TradePilot intraday forecasts.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS market_vision_forecasts (
  forecast_id TEXT PRIMARY KEY,
  instrument TEXT NOT NULL,
  model_version TEXT NOT NULL,
  anchor_time_ms INTEGER NOT NULL,
  anchor_price REAL NOT NULL,
  neutral_threshold REAL NOT NULL DEFAULT 0.1,
  predicted_direction TEXT NOT NULL CHECK (predicted_direction IN ('HAUSSIER','BAISSIER','NEUTRE')),
  scenarios_json TEXT NOT NULL,
  vision_status TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX IF NOT EXISTS idx_market_vision_forecasts_anchor
  ON market_vision_forecasts(instrument, anchor_time_ms DESC);

CREATE TABLE IF NOT EXISTS market_vision_outcomes (
  id TEXT PRIMARY KEY,
  forecast_id TEXT NOT NULL REFERENCES market_vision_forecasts(forecast_id) ON DELETE CASCADE,
  horizon_minutes INTEGER NOT NULL CHECK (horizon_minutes IN (15,60)),
  target_time_ms INTEGER NOT NULL,
  observed_time_ms INTEGER NOT NULL,
  observed_price REAL NOT NULL,
  actual_direction TEXT NOT NULL CHECK (actual_direction IN ('HAUSSIER','BAISSIER','NEUTRE')),
  predicted_direction TEXT NOT NULL CHECK (predicted_direction IN ('HAUSSIER','BAISSIER','NEUTRE')),
  direction_correct INTEGER NOT NULL CHECK (direction_correct IN (0,1)),
  absolute_move REAL NOT NULL,
  evaluated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE(forecast_id, horizon_minutes)
);

CREATE INDEX IF NOT EXISTS idx_market_vision_outcomes_horizon
  ON market_vision_outcomes(horizon_minutes, evaluated_at DESC);
