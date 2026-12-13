import type { InferEnv, UnwrapConfig } from "cf/config";
import type workerConfig from "../cloudflare.config.ts";

type ConfiguredWorkerEnv = InferEnv<
  UnwrapConfig<UnwrapConfig<typeof workerConfig>["worker"]>
>;

export interface Env extends ConfiguredWorkerEnv {
  /** Optional Workers secret salt mixed into daily ephemeral session hashing */
  SESSION_HASH_SALT?: string;
  /** Optional comma-separated allowlist of additional origins allowed for CORS */
  ALLOWED_ORIGINS?: string;
}

export interface ParsedIgluUri {
  uri: string;
  vendor: string;
  name: string;
  format: string;
  version: string;
  model: number;
  revision: number;
  addition: number;
}

export interface SelfDescribingJson {
  schema: string;
  data: Record<string, unknown>;
}

export interface AtomicEventRow {
  event_id: string;
  collector_tstamp: string;
  dvce_created_tstamp: string | null;
  dvce_sent_tstamp: string | null;
  derived_tstamp: string;
  event_date: string;
  app_id: string;
  platform: string;
  v_tracker: string | null;
  v_collector: string;
  v_etl: string;
  event: string;
  event_vendor: string | null;
  event_name: string | null;
  event_format: string | null;
  event_version: string | null;
  schema_uri: string | null;
  page_urlpath: string | null;
  page_title: string | null;
  refr_medium: string;
  refr_urlhost: string | null;
  geo_country: string;
  geo_continent: string;
  geo_timezone: string | null;
  br_family: string;
  os_family: string;
  dvce_type: string;
  ephemeral_session_hash: string;
  pp_xoffset_min: number | null;
  pp_xoffset_max: number | null;
  pp_yoffset_min: number | null;
  pp_yoffset_max: number | null;
  search_term: string | null;
  search_result_count: number | null;
  search_is_zero_result: number | null;
  interaction_action: string | null;
  interaction_category: string | null;
  interaction_parameter: string | null;
  interaction_copied_field: string | null;
  bulk_action: string | null;
  ctx_view: string | null;
  ctx_theme: string | null;
  ctx_cheatsheet_version: string | null;
  unstruct_event_json: string | null;
  contexts_json: string | null;
}

export type BadEventFailureType =
  | "adapter_failures"
  | "schema_violations"
  | "enrichment_failures";

export interface BadEventRow {
  id: string;
  collector_tstamp: string;
  event_date: string;
  failure_type: BadEventFailureType;
  schema_key: string | null;
  error_summary: string;
  errors_json: string;
  raw_payload_snippet: string;
}

export interface UsageOverviewResponse {
  generatedAt: string;
  windowDays: number;
  pipeline: {
    goodEvents: number;
    badEvents: number;
    validityRate: number;
    uniqueSessions: number;
    pageViews: number;
    pagePings: number;
    unstructEvents: number;
    estimatedEngagedMinutes: number;
    totalSearches: number;
    zeroResultSearches: number;
    zeroResultRate: number;
  };
  dailyTimeline: Array<{
    date: string;
    good: number;
    bad: number;
    pageViews: number;
    pagePings: number;
    unstruct: number;
  }>;
  topSearches: Array<{
    term: string;
    count: number;
    avgResults: number;
  }>;
  zeroResultSearches: Array<{
    term: string;
    count: number;
  }>;
  topParameters: Array<{
    parameter: string;
    category: string;
    expands: number;
    copies: number;
    docClicks: number;
    total: number;
  }>;
  topCopiedFields: Array<{
    field: string;
    count: number;
  }>;
  schemaMetrics: Array<{
    schemaUri: string;
    goodCount: number;
    badCount: number;
    lastSeen: string | null;
  }>;
  breakdowns: {
    countries: Array<{ label: string; count: number }>;
    devices: Array<{ label: string; count: number }>;
    browsers: Array<{ label: string; count: number }>;
    referrers: Array<{ label: string; count: number }>;
  };
  recentGood: Array<{
    event_id: string;
    derived_tstamp: string;
    event: string;
    event_name: string | null;
    schema_uri: string | null;
    page_urlpath: string | null;
    geo_country: string;
    dvce_type: string;
    br_family: string;
    summary: string;
  }>;
  recentBad: Array<{
    id: string;
    collector_tstamp: string;
    failure_type: string;
    schema_key: string | null;
    error_summary: string;
    raw_payload_snippet: string;
  }>;
}
