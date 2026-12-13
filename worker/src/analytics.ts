import { CUSTOM_SCHEMA_URIS } from "./schemaRegistry.ts";
import type { UsageOverviewResponse } from "./types.ts";

const PAGE_PING_HEARTBEAT_SECONDS = 10;
const CHEATSHEET_CONTEXT_URI =
  "iglu:digital.hermann/cheatsheet_context/jsonschema/1-0-0";

interface DailyRollupRow {
  event_date: string;
  good_events: number;
  bad_events: number;
  page_views: number;
  page_pings: number;
  unstruct_events: number;
  unique_sessions: number;
  searches: number;
  zero_result_searches: number;
}

interface TimelineLiveGoodRow {
  event_date: string;
  good: number;
  page_views: number;
  page_pings: number;
  unstruct: number;
  unique_sessions: number;
  searches: number;
  zero_result_searches: number;
}

interface TimelineBadRow {
  event_date: string;
  bad: number;
}

interface SearchRow {
  term: string;
  cnt: number;
  avg_results: number;
}

interface ZeroSearchRow {
  term: string;
  cnt: number;
}

interface ParamRow {
  parameter: string;
  category: string;
  expands: number;
  copies: number;
  doc_clicks: number;
  total: number;
}

interface LabelCountRow {
  label: string;
  cnt: number;
}

interface SchemaGoodRow {
  schema_uri: string;
  cnt: number;
  last_seen: string;
}

interface BreakdownAndContextRow {
  geo_country: string | null;
  dvce_type: string | null;
  br_family: string | null;
  refr_medium: string | null;
  cnt: number;
  ctx_cnt: number;
  ctx_last_seen: string | null;
}

interface SchemaBadRow {
  schema_key: string;
  cnt: number;
}

interface RecentGoodRaw {
  event_id: string;
  derived_tstamp: string;
  event: string;
  event_name: string | null;
  schema_uri: string | null;
  page_urlpath: string | null;
  geo_country: string;
  dvce_type: string;
  br_family: string;
  search_term: string | null;
  search_result_count: number | null;
  interaction_action: string | null;
  interaction_parameter: string | null;
  bulk_action: string | null;
}

interface RecentBadRaw {
  id: string;
  collector_tstamp: string;
  failure_type: string;
  schema_key: string | null;
  error_summary: string;
}

function summarizeRecentEvent(row: RecentGoodRaw): string {
  if (row.event === "pv") {
    return `Viewed ${row.page_urlpath || "/"}`;
  }
  if (row.event === "pp") {
    return `Engaged ping (+${PAGE_PING_HEARTBEAT_SECONDS}s) on ${row.page_urlpath || "/"}`;
  }
  if (row.event_name === "cheatsheet_search" && row.search_term) {
    return `Searched "${row.search_term}" (${row.search_result_count ?? 0} results)`;
  }
  if (row.event_name === "parameter_interaction" && row.interaction_parameter) {
    return `${row.interaction_action || "interacted"} parameter "${row.interaction_parameter}"`;
  }
  if (row.event_name === "bulk_action" && row.bulk_action) {
    return `Bulk action: ${row.bulk_action}`;
  }
  return row.event_name || row.event;
}

function addCount(counts: Map<string, number>, key: string, delta: number): void {
  counts.set(key, (counts.get(key) ?? 0) + delta);
}

function topBreakdown(
  counts: Map<string, number>,
  limit: number
): Array<{ label: string; count: number }> {
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([label, count]) => ({ label, count }));
}

export async function queryUsageOverview(
  db: D1Database,
  windowDays: number = 30,
  nowMs: number = Date.now()
): Promise<UsageOverviewResponse> {
  const safeDays = Math.max(1, Math.min(90, Math.floor(windowDays)));
  const todayDate = new Date(nowMs).toISOString().slice(0, 10);
  // Inclusive calendar window of exactly `safeDays` days (e.g., 7d = today minus 6 days .. today)
  const cutoffDate = new Date(nowMs - (safeDays - 1) * 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);

  // Run all overview read queries in one D1 batch round-trip.
  const batchResults = await db.batch([
    // 0: Historical days served directly from pre-aggregated daily_rollups
    db.prepare(`
      SELECT
        event_date, good_events, bad_events, page_views, page_pings,
        unstruct_events, unique_sessions, searches, zero_result_searches
      FROM daily_rollups
      WHERE event_date >= ?
        AND event_date < ?
      ORDER BY event_date ASC
    `).bind(cutoffDate, todayDate),

    // 1: Live rows for today plus any historical day in the window not yet rolled up
    db.prepare(`
      SELECT
        event_date,
        COUNT(*) AS good,
        SUM(CASE WHEN event = 'pv' THEN 1 ELSE 0 END) AS page_views,
        SUM(CASE WHEN event = 'pp' THEN 1 ELSE 0 END) AS page_pings,
        SUM(CASE WHEN event = 'ue' THEN 1 ELSE 0 END) AS unstruct,
        COUNT(DISTINCT ephemeral_session_hash) AS unique_sessions,
        SUM(CASE WHEN event_name = 'cheatsheet_search' AND search_term IS NOT NULL AND search_term != '[redacted]' THEN 1 ELSE 0 END) AS searches,
        SUM(CASE WHEN search_is_zero_result = 1 AND search_term IS NOT NULL AND search_term != '[redacted]' THEN 1 ELSE 0 END) AS zero_result_searches
      FROM atomic_events
      WHERE event_date >= ?
        AND (
          event_date >= ?
          OR event_date NOT IN (
            SELECT event_date FROM daily_rollups WHERE event_date >= ? AND event_date < ?
          )
        )
      GROUP BY event_date
      ORDER BY event_date ASC
    `).bind(cutoffDate, todayDate, cutoffDate, todayDate),

    // 2: Live bad-event timeline for today plus any unrolled days
    db.prepare(`
      SELECT event_date, COUNT(*) AS bad
      FROM bad_events
      WHERE event_date >= ?
        AND (
          event_date >= ?
          OR event_date NOT IN (
            SELECT event_date FROM daily_rollups WHERE event_date >= ? AND event_date < ?
          )
        )
      GROUP BY event_date
      ORDER BY event_date ASC
    `).bind(cutoffDate, todayDate, cutoffDate, todayDate),

    // 3: Top searches (uses covering partial index on search_term IS NOT NULL)
    db.prepare(`
      SELECT
        search_term AS term,
        COUNT(*) AS cnt,
        ROUND(AVG(search_result_count), 1) AS avg_results
      FROM atomic_events
      WHERE event_date >= ?
        AND search_term IS NOT NULL
        AND search_term != '[redacted]'
      GROUP BY search_term
      ORDER BY cnt DESC
      LIMIT 12
    `).bind(cutoffDate),

    // 4: Zero-result searches (uses covering partial index on search_term IS NOT NULL)
    db.prepare(`
      SELECT search_term AS term, COUNT(*) AS cnt
      FROM atomic_events
      WHERE event_date >= ?
        AND search_is_zero_result = 1
        AND search_term IS NOT NULL
        AND search_term != '[redacted]'
      GROUP BY search_term
      ORDER BY cnt DESC
      LIMIT 10
    `).bind(cutoffDate),

    // 5: Top parameters (uses covering partial index on interaction_parameter IS NOT NULL)
    db.prepare(`
      SELECT
        interaction_parameter AS parameter,
        MAX(interaction_category) AS category,
        SUM(CASE WHEN interaction_action = 'expand' THEN 1 ELSE 0 END) AS expands,
        SUM(CASE WHEN interaction_action = 'copy_value' THEN 1 ELSE 0 END) AS copies,
        SUM(CASE WHEN interaction_action = 'doc_click' THEN 1 ELSE 0 END) AS doc_clicks,
        COUNT(*) AS total
      FROM atomic_events
      WHERE event_date >= ?
        AND interaction_parameter IS NOT NULL
      GROUP BY interaction_parameter
      ORDER BY total DESC
      LIMIT 12
    `).bind(cutoffDate),

    // 6: Most copied fields (uses covering partial index on interaction_copied_field IS NOT NULL)
    db.prepare(`
      SELECT interaction_copied_field AS label, COUNT(*) AS cnt
      FROM atomic_events
      WHERE event_date >= ?
        AND interaction_copied_field IS NOT NULL
      GROUP BY interaction_copied_field
      ORDER BY cnt DESC
      LIMIT 8
    `).bind(cutoffDate),

    // 7: Self-describing event schemas (uses covering partial index on schema_uri IS NOT NULL)
    db.prepare(`
      SELECT schema_uri, COUNT(*) AS cnt, MAX(derived_tstamp) AS last_seen
      FROM atomic_events
      WHERE event_date >= ?
        AND schema_uri IS NOT NULL
      GROUP BY schema_uri
    `).bind(cutoffDate),

    // 8: Quarantined schemas
    db.prepare(`
      SELECT schema_key, COUNT(*) AS cnt
      FROM bad_events
      WHERE event_date >= ?
        AND schema_key IS NOT NULL
      GROUP BY schema_key
      ORDER BY cnt DESC
      LIMIT 50
    `).bind(cutoffDate),

    // 9: Single covering-index pass for all 4 audience breakdowns + attached cheatsheet_context count
    db.prepare(`
      SELECT
        geo_country,
        dvce_type,
        br_family,
        refr_medium,
        COUNT(*) AS cnt,
        SUM(CASE WHEN ctx_cheatsheet_version IS NOT NULL THEN 1 ELSE 0 END) AS ctx_cnt,
        MAX(CASE WHEN ctx_cheatsheet_version IS NOT NULL THEN derived_tstamp END) AS ctx_last_seen
      FROM atomic_events
      WHERE event_date >= ?
      GROUP BY geo_country, dvce_type, br_family, refr_medium
    `).bind(cutoffDate),

    // 10: Recent good events (uses idx_atomic_derived_tstamp descending index scan; LIMIT 15)
    db.prepare(`
      SELECT
        event_id, derived_tstamp, event, event_name, schema_uri,
        page_urlpath, geo_country, dvce_type, br_family,
        search_term, search_result_count,
        interaction_action, interaction_parameter, bulk_action
      FROM atomic_events
      WHERE derived_tstamp >= ?
      ORDER BY derived_tstamp DESC, collector_tstamp DESC
      LIMIT 15
    `).bind(cutoffDate),

    // 11: Recent bad events (uses idx_bad_collector_tstamp descending index scan; LIMIT 15)
    db.prepare(`
      -- raw_payload_snippet stays in the database for debugging; it is never published.
      SELECT id, collector_tstamp, failure_type, schema_key, error_summary
      FROM bad_events
      WHERE collector_tstamp >= ?
      ORDER BY collector_tstamp DESC
      LIMIT 15
    `).bind(cutoffDate),
  ]);

  const rollupsRes = batchResults[0] as D1Result<DailyRollupRow>;
  const liveGoodTimelineRes = batchResults[1] as D1Result<TimelineLiveGoodRow>;
  const liveBadTimelineRes = batchResults[2] as D1Result<TimelineBadRow>;
  const topSearchesRes = batchResults[3] as D1Result<SearchRow>;
  const zeroSearchesRes = batchResults[4] as D1Result<ZeroSearchRow>;
  const topParamsRes = batchResults[5] as D1Result<ParamRow>;
  const copiedFieldsRes = batchResults[6] as D1Result<LabelCountRow>;
  const schemaGoodRes = batchResults[7] as D1Result<SchemaGoodRow>;
  const schemaBadRes = batchResults[8] as D1Result<SchemaBadRow>;
  const breakdownsRes = batchResults[9] as D1Result<BreakdownAndContextRow>;
  const recentGoodRes = batchResults[10] as D1Result<RecentGoodRaw>;
  const recentBadRes = batchResults[11] as D1Result<RecentBadRaw>;

  const countryCounts = new Map<string, number>();
  const deviceCounts = new Map<string, number>();
  const browserCounts = new Map<string, number>();
  const referrerCounts = new Map<string, number>();
  let ctxGoodCount = 0;
  let ctxLastSeen: string | null = null;

  for (const row of breakdownsRes.results || []) {
    const cnt = Number(row.cnt || 0);
    addCount(countryCounts, row.geo_country || "XX", cnt);
    addCount(deviceCounts, row.dvce_type || "Other", cnt);
    addCount(browserCounts, row.br_family || "Other", cnt);
    addCount(referrerCounts, row.refr_medium || "direct", cnt);
    ctxGoodCount += Number(row.ctx_cnt || 0);
    if (row.ctx_last_seen && (!ctxLastSeen || row.ctx_last_seen > ctxLastSeen)) {
      ctxLastSeen = row.ctx_last_seen;
    }
  }

  // Merge historical daily_rollups with live same-day (and unrolled) rows
  const dailyMap = new Map<
    string,
    {
      date: string;
      good: number;
      bad: number;
      pageViews: number;
      pagePings: number;
      unstruct: number;
      uniqueSessions: number;
      searches: number;
      zeroResultSearches: number;
    }
  >();

  for (const row of rollupsRes.results || []) {
    dailyMap.set(row.event_date, {
      date: row.event_date,
      good: Number(row.good_events || 0),
      bad: Number(row.bad_events || 0),
      pageViews: Number(row.page_views || 0),
      pagePings: Number(row.page_pings || 0),
      unstruct: Number(row.unstruct_events || 0),
      uniqueSessions: Number(row.unique_sessions || 0),
      searches: Number(row.searches || 0),
      zeroResultSearches: Number(row.zero_result_searches || 0),
    });
  }

  for (const row of liveGoodTimelineRes.results || []) {
    const existing = dailyMap.get(row.event_date) || {
      date: row.event_date,
      good: 0,
      bad: 0,
      pageViews: 0,
      pagePings: 0,
      unstruct: 0,
      uniqueSessions: 0,
      searches: 0,
      zeroResultSearches: 0,
    };
    existing.good = Number(row.good || 0);
    existing.pageViews = Number(row.page_views || 0);
    existing.pagePings = Number(row.page_pings || 0);
    existing.unstruct = Number(row.unstruct || 0);
    existing.uniqueSessions = Number(row.unique_sessions || 0);
    existing.searches = Number(row.searches || 0);
    existing.zeroResultSearches = Number(row.zero_result_searches || 0);
    dailyMap.set(row.event_date, existing);
  }

  for (const row of liveBadTimelineRes.results || []) {
    const existing = dailyMap.get(row.event_date) || {
      date: row.event_date,
      good: 0,
      bad: 0,
      pageViews: 0,
      pagePings: 0,
      unstruct: 0,
      uniqueSessions: 0,
      searches: 0,
      zeroResultSearches: 0,
    };
    existing.bad = Number(row.bad || 0);
    dailyMap.set(row.event_date, existing);
  }

  const sortedDays = Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date));

  let goodEvents = 0;
  let badEvents = 0;
  let uniqueSessions = 0;
  let pageViews = 0;
  let pagePings = 0;
  let unstructEvents = 0;
  let totalSearches = 0;
  let zeroResultSearches = 0;

  for (const day of sortedDays) {
    goodEvents += day.good;
    badEvents += day.bad;
    uniqueSessions += day.uniqueSessions;
    pageViews += day.pageViews;
    pagePings += day.pagePings;
    unstructEvents += day.unstruct;
    totalSearches += day.searches;
    zeroResultSearches += day.zeroResultSearches;
  }

  const totalProcessed = goodEvents + badEvents;
  const validityRate =
    totalProcessed > 0 ? Number(((goodEvents / totalProcessed) * 100).toFixed(2)) : 100;

  const dailyTimeline = sortedDays.map((day) => ({
    date: day.date,
    good: day.good,
    bad: day.bad,
    pageViews: day.pageViews,
    pagePings: day.pagePings,
    unstruct: day.unstruct,
  }));

  // Merge Schema Registry counts (self-describing events + attached cheatsheet_context entities)
  const schemaMap = new Map<
    string,
    { schemaUri: string; goodCount: number; badCount: number; lastSeen: string | null }
  >();
  for (const uri of CUSTOM_SCHEMA_URIS) {
    schemaMap.set(uri, { schemaUri: uri, goodCount: 0, badCount: 0, lastSeen: null });
  }
  for (const row of schemaGoodRes.results || []) {
    const entry = schemaMap.get(row.schema_uri) || {
      schemaUri: row.schema_uri,
      goodCount: 0,
      badCount: 0,
      lastSeen: null,
    };
    entry.goodCount = Number(row.cnt || 0);
    entry.lastSeen = row.last_seen || null;
    schemaMap.set(row.schema_uri, entry);
  }

  if (ctxGoodCount > 0) {
    const ctxEntry = schemaMap.get(CHEATSHEET_CONTEXT_URI) || {
      schemaUri: CHEATSHEET_CONTEXT_URI,
      goodCount: 0,
      badCount: 0,
      lastSeen: null,
    };
    ctxEntry.goodCount += ctxGoodCount;
    if (ctxLastSeen && (!ctxEntry.lastSeen || ctxLastSeen > ctxEntry.lastSeen)) {
      ctxEntry.lastSeen = ctxLastSeen;
    }
    schemaMap.set(CHEATSHEET_CONTEXT_URI, ctxEntry);
  }

  for (const row of schemaBadRes.results || []) {
    const entry = schemaMap.get(row.schema_key) || {
      schemaUri: row.schema_key,
      goodCount: 0,
      badCount: 0,
      lastSeen: null,
    };
    entry.badCount = Number(row.cnt || 0);
    schemaMap.set(row.schema_key, entry);
  }

  return {
    generatedAt: new Date(nowMs).toISOString(),
    windowDays: safeDays,
    pipeline: {
      goodEvents,
      badEvents,
      validityRate,
      uniqueSessions,
      pageViews,
      pagePings,
      unstructEvents,
      estimatedEngagedMinutes: Number(((pagePings * PAGE_PING_HEARTBEAT_SECONDS) / 60).toFixed(1)),
      totalSearches,
      zeroResultSearches,
      zeroResultRate:
        totalSearches > 0 ? Number(((zeroResultSearches / totalSearches) * 100).toFixed(1)) : 0,
    },
    dailyTimeline,
    topSearches: (topSearchesRes.results || []).map((r) => ({
      term: r.term,
      count: Number(r.cnt || 0),
      avgResults: Number(r.avg_results || 0),
    })),
    zeroResultSearches: (zeroSearchesRes.results || []).map((r) => ({
      term: r.term,
      count: Number(r.cnt || 0),
    })),
    topParameters: (topParamsRes.results || []).map((r) => ({
      parameter: r.parameter,
      category: r.category,
      expands: Number(r.expands || 0),
      copies: Number(r.copies || 0),
      docClicks: Number(r.doc_clicks || 0),
      total: Number(r.total || 0),
    })),
    topCopiedFields: (copiedFieldsRes.results || []).map((r) => ({
      field: r.label,
      count: Number(r.cnt || 0),
    })),
    schemaMetrics: Array.from(schemaMap.values()),
    breakdowns: {
      countries: topBreakdown(countryCounts, 8),
      devices: topBreakdown(deviceCounts, 6),
      browsers: topBreakdown(browserCounts, 6),
      referrers: topBreakdown(referrerCounts, 6),
    },
    recentGood: (recentGoodRes.results || []).map((r) => ({
      event_id: r.event_id,
      derived_tstamp: r.derived_tstamp,
      event: r.event,
      event_name: r.event_name,
      schema_uri: r.schema_uri,
      page_urlpath: r.page_urlpath,
      geo_country: r.geo_country,
      dvce_type: r.dvce_type,
      br_family: r.br_family,
      summary: summarizeRecentEvent(r),
    })),
    recentBad: (recentBadRes.results || []).map((r) => ({
      id: r.id,
      collector_tstamp: r.collector_tstamp,
      failure_type: r.failure_type,
      schema_key: r.schema_key,
      error_summary: r.error_summary,
    })),
  };
}
