-- D1-backed, atomic per-workspace API rate limits.
-- Replaces one KV write per authenticated request and preserves fail-closed behavior.
CREATE TABLE IF NOT EXISTS workspace_rate_limits (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  route TEXT NOT NULL,
  window_bucket INTEGER NOT NULL,
  request_count INTEGER NOT NULL DEFAULT 0 CHECK (request_count >= 0),
  expires_at INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (workspace_id, route, window_bucket)
);
CREATE INDEX IF NOT EXISTS idx_workspace_rate_limits_expiry
  ON workspace_rate_limits(expires_at);
