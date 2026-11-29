-- Extended forecast evaluation horizons without rewriting the existing outcomes table.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS market_vision_horizon_outcomes (
  id TEXT PRIMARY KEY,
  forecast_id TEXT NOT NULL REFERENCES market_vision_forecasts(forecast_id) ON DELETE CASCADE,
  horizon_minutes INTEGER NOT NULL CHECK (horizon_minutes IN (15,60,240)),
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

CREATE INDEX IF NOT EXISTS idx_market_vision_horizon_outcomes_horizon
  ON market_vision_horizon_outcomes(horizon_minutes, evaluated_at DESC);

-- Preserve previously evaluated 15m/60m observations in the expanded table.
INSERT OR IGNORE INTO market_vision_horizon_outcomes
  (id,forecast_id,horizon_minutes,target_time_ms,observed_time_ms,observed_price,
   actual_direction,predicted_direction,direction_correct,absolute_move,scenario_results_json,evaluated_at)
SELECT id,forecast_id,horizon_minutes,target_time_ms,observed_time_ms,observed_price,
       actual_direction,predicted_direction,direction_correct,absolute_move,'[]',evaluated_at
FROM market_vision_outcomes
WHERE horizon_minutes IN (15,60);
