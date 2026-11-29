-- Immutable Oracle forecast snapshots, one per closed M5 anchor and model version.
CREATE TABLE IF NOT EXISTS oracle_forecast_snapshots (
  forecast_id TEXT PRIMARY KEY,
  instrument TEXT NOT NULL,
  model_version TEXT NOT NULL,
  anchor_time_ms INTEGER NOT NULL,
  anchor_price REAL NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('SCENARIOS_CONDITIONNELS')),
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE(instrument, anchor_time_ms, model_version)
);
CREATE INDEX IF NOT EXISTS idx_oracle_snapshots_latest
  ON oracle_forecast_snapshots(instrument, anchor_time_ms DESC);
