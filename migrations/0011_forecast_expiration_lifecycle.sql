-- Track forecast horizons whose observation window was irretrievably missed.
-- Expired horizons are excluded from future pending scans and never counted as outcomes.
CREATE TABLE IF NOT EXISTS market_vision_forecast_expirations (
  id TEXT PRIMARY KEY,
  forecast_id TEXT NOT NULL REFERENCES market_vision_forecasts(forecast_id) ON DELETE CASCADE,
  horizon_minutes INTEGER NOT NULL CHECK (horizon_minutes IN (15,60,240,1440)),
  reason TEXT NOT NULL CHECK (reason IN ('OBSERVATION_WINDOW_MISSED')),
  expired_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE(forecast_id, horizon_minutes)
);

CREATE INDEX IF NOT EXISTS idx_market_vision_forecast_expirations_lookup
  ON market_vision_forecast_expirations(forecast_id, horizon_minutes);
