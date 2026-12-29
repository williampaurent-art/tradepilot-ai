-- Latest MT5 quote and candle snapshots. One row per stream key; no KV writes.
CREATE TABLE IF NOT EXISTS mt5_bridge_state (
  state_key TEXT PRIMARY KEY,
  payload_json TEXT NOT NULL,
  updated_at_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mt5_bridge_state_updated
  ON mt5_bridge_state(updated_at_ms);
