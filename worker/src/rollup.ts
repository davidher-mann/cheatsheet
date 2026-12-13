const RETENTION_DAYS = 90;
const RETENTION_DELETE_BATCH_SIZE = 5000;
const MAX_RETENTION_DELETE_BATCHES = 5;

async function deleteExpiredRowsBounded(
  db: D1Database,
  table: "atomic_events" | "bad_events",
  retentionCutoff: string
): Promise<number> {
  let deleted = 0;
  for (let i = 0; i < MAX_RETENTION_DELETE_BATCHES; i += 1) {
    const res = await db
      .prepare(
        `DELETE FROM ${table} WHERE rowid IN (SELECT rowid FROM ${table} WHERE event_date < ? LIMIT ?)`
      )
      .bind(retentionCutoff, RETENTION_DELETE_BATCH_SIZE)
      .run();
    const changes = Number(res.meta?.changes || 0);
    deleted += changes;
    if (changes < RETENTION_DELETE_BATCH_SIZE) {
      break;
    }
  }
  return deleted;
}

/**
 * Hourly scheduled job (Cron Trigger):
 * 1. Recomputes daily modeled aggregates for the recent window into `daily_rollups`.
 * 2. Prunes atomic_events and bad_events older than 90 days in bounded batches to stay safely within D1 limits.
 */
export async function runHourlyRollupAndRetention(
  db: D1Database,
  nowMs: number = Date.now()
): Promise<{
  rollupCutoff: string;
  retentionCutoff: string;
  prunedAtomic: number;
  prunedBad: number;
}> {
  const nowIso = new Date(nowMs).toISOString();
  const rollupCutoff = new Date(nowMs - 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const retentionCutoff = new Date(nowMs - RETENTION_DAYS * 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);

  await db
    .prepare(`
      INSERT INTO daily_rollups (
        event_date, good_events, bad_events, page_views, page_pings,
        unstruct_events, unique_sessions, searches, zero_result_searches, updated_at
      )
      SELECT
        d.event_date,
        COALESCE(g.good_events, 0),
        COALESCE(b.bad_events, 0),
        COALESCE(g.page_views, 0),
        COALESCE(g.page_pings, 0),
        COALESCE(g.unstruct_events, 0),
        COALESCE(g.unique_sessions, 0),
        COALESCE(g.searches, 0),
        COALESCE(g.zero_result_searches, 0),
        ?
      FROM (
        SELECT event_date FROM atomic_events WHERE event_date >= ?
        UNION
        SELECT event_date FROM bad_events WHERE event_date >= ?
      ) d
      LEFT JOIN (
        SELECT
          event_date,
          COUNT(*) AS good_events,
          SUM(CASE WHEN event = 'pv' THEN 1 ELSE 0 END) AS page_views,
          SUM(CASE WHEN event = 'pp' THEN 1 ELSE 0 END) AS page_pings,
          SUM(CASE WHEN event = 'ue' THEN 1 ELSE 0 END) AS unstruct_events,
          COUNT(DISTINCT ephemeral_session_hash) AS unique_sessions,
          SUM(CASE WHEN event_name = 'cheatsheet_search' AND search_term IS NOT NULL AND search_term != '[redacted]' THEN 1 ELSE 0 END) AS searches,
          SUM(CASE WHEN search_is_zero_result = 1 AND search_term IS NOT NULL AND search_term != '[redacted]' THEN 1 ELSE 0 END) AS zero_result_searches
        FROM atomic_events
        WHERE event_date >= ?
        GROUP BY event_date
      ) g ON g.event_date = d.event_date
      LEFT JOIN (
        SELECT event_date, COUNT(*) AS bad_events
        FROM bad_events
        WHERE event_date >= ?
        GROUP BY event_date
      ) b ON b.event_date = d.event_date
      ON CONFLICT(event_date) DO UPDATE SET
        good_events = excluded.good_events,
        bad_events = excluded.bad_events,
        page_views = excluded.page_views,
        page_pings = excluded.page_pings,
        unstruct_events = excluded.unstruct_events,
        unique_sessions = excluded.unique_sessions,
        searches = excluded.searches,
        zero_result_searches = excluded.zero_result_searches,
        updated_at = excluded.updated_at
    `)
    .bind(nowIso, rollupCutoff, rollupCutoff, rollupCutoff, rollupCutoff)
    .run();

  const [prunedAtomic, prunedBad] = await Promise.all([
    deleteExpiredRowsBounded(db, "atomic_events", retentionCutoff),
    deleteExpiredRowsBounded(db, "bad_events", retentionCutoff),
  ]);

  return { rollupCutoff, retentionCutoff, prunedAtomic, prunedBad };
}
