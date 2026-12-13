-- D1-backed overview cache and covering/sorting indexes for /api/usage/overview.
-- Cloudflare's Cache API (caches.default) is a no-op on *.workers.dev subdomains, so caching the
-- 3 window payloads (7d, 30d, 90d) in D1 keeps repeat reads and ?fresh=1 cooldown enforcement to a
-- single primary-key lookup across all PoPs and isolates.

CREATE TABLE IF NOT EXISTS overview_cache (
  window_days INTEGER PRIMARY KEY,
  cached_at_ms INTEGER NOT NULL,
  payload_json TEXT NOT NULL
);

-- Serves recentGood (WHERE derived_tstamp >= ? ORDER BY derived_tstamp DESC, collector_tstamp DESC LIMIT 15)
-- as a 15-row index scan with no full-window filesort.
CREATE INDEX IF NOT EXISTS idx_atomic_derived_tstamp
  ON atomic_events(derived_tstamp DESC, collector_tstamp DESC);

-- Covering index for the single-pass audience breakdowns (countries, devices, browsers, referrers)
-- plus attached cheatsheet_context count, avoiding 5 separate table scans.
CREATE INDEX IF NOT EXISTS idx_atomic_event_date_breakdowns
  ON atomic_events(
    event_date,
    geo_country,
    dvce_type,
    br_family,
    refr_medium,
    ctx_cheatsheet_version,
    derived_tstamp
  );

-- Covering partial indexes for sparse self-describing event dimensions so pv/pp rows are skipped
-- and GROUP BY executes without touching the main table heap or creating a temp B-tree for grouping.
CREATE INDEX IF NOT EXISTS idx_atomic_search_covering
  ON atomic_events(search_term, event_date, search_is_zero_result, search_result_count)
  WHERE search_term IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_atomic_interaction_covering
  ON atomic_events(interaction_parameter, event_date, interaction_category, interaction_action)
  WHERE interaction_parameter IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_atomic_copied_covering
  ON atomic_events(interaction_copied_field, event_date)
  WHERE interaction_copied_field IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_atomic_schema_covering
  ON atomic_events(schema_uri, event_date, derived_tstamp)
  WHERE schema_uri IS NOT NULL;
