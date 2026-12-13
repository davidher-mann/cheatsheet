-- Snowplow-compatible canonical atomic events, bad rows, and modeled rollups for Cloudflare D1 (SQLite).

CREATE TABLE IF NOT EXISTS atomic_events (
  event_id TEXT PRIMARY KEY,
  collector_tstamp TEXT NOT NULL,
  dvce_created_tstamp TEXT,
  dvce_sent_tstamp TEXT,
  derived_tstamp TEXT NOT NULL,
  event_date TEXT NOT NULL,
  app_id TEXT NOT NULL,
  platform TEXT NOT NULL,
  v_tracker TEXT,
  v_collector TEXT NOT NULL,
  v_etl TEXT NOT NULL,
  event TEXT NOT NULL,
  event_vendor TEXT,
  event_name TEXT,
  event_format TEXT,
  event_version TEXT,
  schema_uri TEXT,
  page_urlpath TEXT,
  page_title TEXT,
  refr_medium TEXT,
  refr_urlhost TEXT,
  geo_country TEXT,
  geo_continent TEXT,
  geo_timezone TEXT,
  br_family TEXT,
  os_family TEXT,
  dvce_type TEXT,
  ephemeral_session_hash TEXT,
  pp_xoffset_min INTEGER,
  pp_xoffset_max INTEGER,
  pp_yoffset_min INTEGER,
  pp_yoffset_max INTEGER,
  -- Extracted dimensions for fast indexed analytics on cheatsheet self-describing events
  search_term TEXT,
  search_result_count INTEGER,
  search_is_zero_result INTEGER,
  interaction_action TEXT,
  interaction_category TEXT,
  interaction_parameter TEXT,
  interaction_copied_field TEXT,
  bulk_action TEXT,
  ctx_view TEXT,
  ctx_theme TEXT,
  ctx_cheatsheet_version TEXT,
  unstruct_event_json TEXT,
  contexts_json TEXT
);

CREATE INDEX IF NOT EXISTS idx_atomic_event_date ON atomic_events(event_date);
CREATE INDEX IF NOT EXISTS idx_atomic_collector_tstamp ON atomic_events(collector_tstamp DESC);
CREATE INDEX IF NOT EXISTS idx_atomic_event_type ON atomic_events(event, event_date);
CREATE INDEX IF NOT EXISTS idx_atomic_schema_uri ON atomic_events(schema_uri, event_date);
CREATE INDEX IF NOT EXISTS idx_atomic_search_term ON atomic_events(search_term) WHERE search_term IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_atomic_interaction_param ON atomic_events(interaction_parameter, interaction_action) WHERE interaction_parameter IS NOT NULL;

-- Quarantined invalid payloads mirroring Snowplow badrows (schema_violations / adapter_failures)
CREATE TABLE IF NOT EXISTS bad_events (
  id TEXT PRIMARY KEY,
  collector_tstamp TEXT NOT NULL,
  event_date TEXT NOT NULL,
  failure_type TEXT NOT NULL,
  schema_key TEXT,
  error_summary TEXT NOT NULL,
  errors_json TEXT NOT NULL,
  raw_payload_snippet TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_bad_collector_tstamp ON bad_events(collector_tstamp DESC);
CREATE INDEX IF NOT EXISTS idx_bad_event_date ON bad_events(event_date);
CREATE INDEX IF NOT EXISTS idx_bad_failure_type ON bad_events(failure_type, event_date);

-- Modeled daily rollup table populated by the hourly Cron Trigger (keeps /api/usage queries fast)
CREATE TABLE IF NOT EXISTS daily_rollups (
  event_date TEXT PRIMARY KEY,
  good_events INTEGER NOT NULL DEFAULT 0,
  bad_events INTEGER NOT NULL DEFAULT 0,
  page_views INTEGER NOT NULL DEFAULT 0,
  page_pings INTEGER NOT NULL DEFAULT 0,
  unstruct_events INTEGER NOT NULL DEFAULT 0,
  unique_sessions INTEGER NOT NULL DEFAULT 0,
  searches INTEGER NOT NULL DEFAULT 0,
  zero_result_searches INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);
