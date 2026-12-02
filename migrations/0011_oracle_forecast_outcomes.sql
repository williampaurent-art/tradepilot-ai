-- Immutable Oracle forecast evaluation, separated from Market Vision outcomes.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS oracle_forecast_outcomes (
  id TEXT PRIMARY KEY,
  forecast_id TEXT NOT NULL REFERENCES oracle_forecast_snapshots(forecast_id) ON DELETE CASCADE,
  instrument TEXT NOT NULL,
  model_version TEXT NOT NULL,
  horizon_minutes INTEGER NOT NULL CHECK (horizon_minutes IN (15,60,240,1440)),
  dominant_regime TEXT NOT NULL CHECK (dominant_regime IN ('TENDANCE','RANGE','TRANSITION','MIXTE','INDETERMINE')),
  predicted_direction TEXT NOT NULL CHECK (predicted_direction IN ('HAUSSIER','BAISSIER','NEUTRE')),
  actual_direction TEXT NOT NULL CHECK (actual_direction IN ('HAUSSIER','BAISSIER','NEUTRE')),
  direction_correct INTEGER NOT NULL CHECK (direction_correct IN (0,1)),
  anchor_time_ms INTEGER NOT NULL,
  target_time_ms INTEGER NOT NULL,
  observed_time_ms INTEGER NOT NULL,
  anchor_price REAL NOT NULL,
  observed_price REAL NOT NULL,
  neutral_threshold REAL NOT NULL,
  evaluated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE(forecast_id, horizon_minutes)
);

CREATE INDEX IF NOT EXISTS idx_oracle_forecast_outcomes_regime
  ON oracle_forecast_outcomes(instrument, model_version, horizon_minutes, dominant_regime, anchor_time_ms);
