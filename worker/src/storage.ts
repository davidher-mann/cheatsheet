import type { AtomicEventRow, BadEventRow } from "./types.ts";

const INSERT_ATOMIC_SQL = `
INSERT OR IGNORE INTO atomic_events (
  event_id, collector_tstamp, dvce_created_tstamp, dvce_sent_tstamp, derived_tstamp, event_date,
  app_id, platform, v_tracker, v_collector, v_etl,
  event, event_vendor, event_name, event_format, event_version, schema_uri,
  page_urlpath, page_title, refr_medium, refr_urlhost,
  geo_country, geo_continent, geo_timezone, br_family, os_family, dvce_type, ephemeral_session_hash,
  pp_xoffset_min, pp_xoffset_max, pp_yoffset_min, pp_yoffset_max,
  search_term, search_result_count, search_is_zero_result,
  interaction_action, interaction_category, interaction_parameter, interaction_copied_field,
  bulk_action, ctx_view, ctx_theme, ctx_cheatsheet_version,
  unstruct_event_json, contexts_json
) VALUES (
  ?, ?, ?, ?, ?, ?,
  ?, ?, ?, ?, ?,
  ?, ?, ?, ?, ?, ?,
  ?, ?, ?, ?,
  ?, ?, ?, ?, ?, ?, ?,
  ?, ?, ?, ?,
  ?, ?, ?,
  ?, ?, ?, ?,
  ?, ?, ?, ?,
  ?, ?
)`;

const INSERT_BAD_SQL = `
INSERT INTO bad_events (
  id, collector_tstamp, event_date, failure_type, schema_key,
  error_summary, errors_json, raw_payload_snippet
) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`;

export async function persistEvents(
  db: D1Database,
  goodRows: AtomicEventRow[],
  badRows: BadEventRow[]
): Promise<void> {
  const statements: D1PreparedStatement[] = [];

  for (const row of goodRows) {
    statements.push(
      db.prepare(INSERT_ATOMIC_SQL).bind(
        row.event_id,
        row.collector_tstamp,
        row.dvce_created_tstamp,
        row.dvce_sent_tstamp,
        row.derived_tstamp,
        row.event_date,
        row.app_id,
        row.platform,
        row.v_tracker,
        row.v_collector,
        row.v_etl,
        row.event,
        row.event_vendor,
        row.event_name,
        row.event_format,
        row.event_version,
        row.schema_uri,
        row.page_urlpath,
        row.page_title,
        row.refr_medium,
        row.refr_urlhost,
        row.geo_country,
        row.geo_continent,
        row.geo_timezone,
        row.br_family,
        row.os_family,
        row.dvce_type,
        row.ephemeral_session_hash,
        row.pp_xoffset_min,
        row.pp_xoffset_max,
        row.pp_yoffset_min,
        row.pp_yoffset_max,
        row.search_term,
        row.search_result_count,
        row.search_is_zero_result,
        row.interaction_action,
        row.interaction_category,
        row.interaction_parameter,
        row.interaction_copied_field,
        row.bulk_action,
        row.ctx_view,
        row.ctx_theme,
        row.ctx_cheatsheet_version,
        row.unstruct_event_json,
        row.contexts_json
      )
    );
  }

  for (const bad of badRows) {
    statements.push(
      db.prepare(INSERT_BAD_SQL).bind(
        bad.id,
        bad.collector_tstamp,
        bad.event_date,
        bad.failure_type,
        bad.schema_key,
        bad.error_summary,
        bad.errors_json,
        bad.raw_payload_snippet
      )
    );
  }

  if (statements.length > 0) {
    await db.batch(statements);
  }
}

export interface OverviewCacheRow {
  cachedAtMs: number;
  payloadJson: string;
}

function isMissingCacheTableError(error: unknown): boolean {
  return error instanceof Error && error.message.includes("no such table: overview_cache");
}

export async function readOverviewCache(
  db: D1Database,
  windowDays: 7 | 30 | 90
): Promise<OverviewCacheRow | null> {
  try {
    const row = await db
      .prepare("SELECT cached_at_ms, payload_json FROM overview_cache WHERE window_days = ?")
      .bind(windowDays)
      .first<{ cached_at_ms: number; payload_json: string }>();
    if (!row || typeof row.payload_json !== "string") {
      return null;
    }
    return {
      cachedAtMs: Number(row.cached_at_ms || 0),
      payloadJson: row.payload_json,
    };
  } catch (error) {
    if (isMissingCacheTableError(error)) {
      return null;
    }
    throw error;
  }
}

export async function writeOverviewCache(
  db: D1Database,
  windowDays: 7 | 30 | 90,
  cachedAtMs: number,
  payloadJson: string
): Promise<void> {
  try {
    await db
      .prepare(
        `INSERT INTO overview_cache (window_days, cached_at_ms, payload_json)
         VALUES (?, ?, ?)
         ON CONFLICT(window_days) DO UPDATE SET
           cached_at_ms = excluded.cached_at_ms,
           payload_json = excluded.payload_json`
      )
      .bind(windowDays, cachedAtMs, payloadJson)
      .run();
  } catch (error) {
    if (isMissingCacheTableError(error)) {
      return;
    }
    throw error;
  }
}
