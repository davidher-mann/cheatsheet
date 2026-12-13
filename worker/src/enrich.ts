import { ALLOWED_APP_ID, decodeBase64UrlUtf8, stripUrlQuery } from "./tp2.ts";
import { parseIgluUri, publishableSchemaKey, validateSelfDescribingJson } from "./iglu.ts";
import { KNOWN_CATEGORIES, KNOWN_PARAMETERS, KNOWN_PATHS, KNOWN_ROW_LABELS } from "./vocabulary.ts";
import type { AtomicEventRow, BadEventRow, SelfDescribingJson } from "./types.ts";

export { ALLOWED_APP_ID };
// Largest self-describing event, and largest set of entities, stored for one event. What the page
// sends is a few hundred characters; the cap keeps one request from filling the database.
export const MAX_STORED_JSON_CHARS = 4096;
export const REDACTED_SEARCH_TERM = "[redacted]";
// One bad event keeps at most this many error messages: a payload with thousands of unknown
// properties would otherwise store thousands of them.
export const MAX_STORED_ERRORS = 20;
const MAX_ERROR_CHARS = 240;
const ALLOWED_EVENT_TYPES = new Set(["pv", "pp", "ue", "se", "tr", "ti"]);
const COLLECTOR_VERSION = "cf-worker-tp2-1.0.0";
const ETL_VERSION = "cf-edge-enrich-iglu-1.0.0";
const MAX_EPOCH_MS = 8.64e15;

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UNSTRUCT_ENVELOPE_REGEX =
  /^iglu:com\.snowplowanalytics\.snowplow\/unstruct_event\/jsonschema\/1-0-(0|[1-9][0-9]*)$/;
const CONTEXTS_ENVELOPE_REGEX =
  /^iglu:com\.snowplowanalytics\.snowplow\/contexts\/jsonschema\/1-0-(0|[1-9][0-9]*)$/;

const SEARCH_EXACT_OR_SUB_DOMAINS = [
  "bing.com",
  "duckduckgo.com",
  "ecosia.org",
  "baidu.com",
  "kagi.com",
  "search.brave.com",
];
const SEARCH_MULTI_TLD_REGEX =
  /^(?:[a-z0-9-]+\.)*(?:google|yahoo|yandex)\.(?:[a-z]{2,3}|co\.[a-z]{2}|com\.[a-z]{2})$/i;
const SOCIAL_DOMAINS = [
  "github.com",
  "linkedin.com",
  "x.com",
  "twitter.com",
  "t.co",
  "reddit.com",
  "news.ycombinator.com",
  "bsky.app",
  "mastodon.social",
  "fosstodon.org",
  "hachyderm.io",
];

function matchesDomain(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

export interface EdgeRequestContext {
  collectorTstampMs: number;
  userAgent: string;
  country: string;
  continent: string;
  timezone: string | null;
  clientIpHashSeed: string;
  sessionHashSalt?: string;
  host: string;
}

export type ProcessEventResult =
  | { ok: true; row: AtomicEventRow }
  | { ok: false; rejected: true; error: string }
  | { ok: false; rejected?: false; bad: BadEventRow };

function parseEpochMs(raw?: string): number | null {
  if (!raw || !/^\d+$/.test(raw)) {
    return null;
  }
  const n = Number(raw);
  if (!Number.isFinite(n) || Math.abs(n) > MAX_EPOCH_MS) {
    return null;
  }
  const date = new Date(n);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  return n;
}

function safeIsoFromMs(ms: number, fallbackMs: number): string {
  if (Number.isFinite(ms) && Math.abs(ms) <= MAX_EPOCH_MS) {
    const d = new Date(ms);
    if (!Number.isNaN(d.getTime())) {
      return d.toISOString();
    }
  }
  return new Date(fallbackMs).toISOString();
}

export function computeDerivedTimestamp(
  collectorMs: number,
  dtmStr?: string,
  stmStr?: string
): {
  dvceCreatedIso: string | null;
  dvceSentIso: string | null;
  derivedIso: string;
} {
  const safeCollectorMs =
    Number.isFinite(collectorMs) && Math.abs(collectorMs) <= MAX_EPOCH_MS
      ? collectorMs
      : Date.now();
  const dtm = parseEpochMs(dtmStr);
  const stm = parseEpochMs(stmStr);

  const dvceCreatedIso = dtm !== null ? new Date(dtm).toISOString() : null;
  const dvceSentIso = stm !== null ? new Date(stm).toISOString() : null;

  let derivedMs = safeCollectorMs;
  if (dtm !== null && stm !== null && stm >= dtm) {
    const queueDelayMs = stm - dtm;
    if (queueDelayMs >= 0 && queueDelayMs <= 24 * 60 * 60 * 1000) {
      derivedMs = safeCollectorMs - queueDelayMs;
    }
  } else if (dtm !== null) {
    const drift = Math.abs(safeCollectorMs - dtm);
    if (drift <= 10 * 60 * 1000) {
      derivedMs = dtm;
    }
  }

  return {
    dvceCreatedIso,
    dvceSentIso,
    derivedIso: safeIsoFromMs(derivedMs, safeCollectorMs),
  };
}

export function parseUserAgent(ua: string): {
  brFamily: string;
  osFamily: string;
  dvceType: string;
} {
  const lower = ua.toLowerCase();

  let dvceType = "Desktop";
  if (/bot|crawler|spider|headless|curl|wget|playwright/i.test(ua)) {
    dvceType = "Bot/Automated";
  } else if (/ipad|tablet/i.test(ua)) {
    dvceType = "Tablet";
  } else if (/mobi|iphone|android/i.test(ua)) {
    dvceType = "Mobile";
  }

  let brFamily = "Other";
  if (lower.includes("edg/") || lower.includes("edgios/") || lower.includes("edga/")) {
    brFamily = "Edge";
  } else if (lower.includes("firefox/") || lower.includes("fxios/")) {
    brFamily = "Firefox";
  } else if (lower.includes("chromium/")) {
    brFamily = "Chromium";
  } else if (lower.includes("chrome/") || lower.includes("crios/")) {
    brFamily = "Chrome";
  } else if (lower.includes("safari/")) {
    brFamily = "Safari";
  } else if (lower.includes("curl/")) {
    brFamily = "curl";
  }

  let osFamily = "Other";
  if (lower.includes("iphone") || lower.includes("ipad")) osFamily = "iOS";
  else if (lower.includes("android")) osFamily = "Android";
  else if (lower.includes("mac os x")) osFamily = "macOS";
  else if (lower.includes("windows")) osFamily = "Windows";
  else if (lower.includes("linux")) osFamily = "Linux";

  return { brFamily, osFamily, dvceType };
}

export function parseReferer(
  refrUrl: string | undefined,
  currentHost: string
): { medium: string; host: string | null } {
  if (!refrUrl) {
    return { medium: "direct", host: null };
  }
  try {
    const parsed = new URL(refrUrl);
    const host = parsed.hostname.toLowerCase();
    if (host === currentHost.toLowerCase()) {
      return { medium: "internal", host };
    }
    if (
      SEARCH_EXACT_OR_SUB_DOMAINS.some((domain) => matchesDomain(host, domain)) ||
      SEARCH_MULTI_TLD_REGEX.test(host)
    ) {
      return { medium: "search", host };
    }
    if (SOCIAL_DOMAINS.some((domain) => matchesDomain(host, domain))) {
      return { medium: "social", host };
    }
    return { medium: "referral", host };
  } catch {
    return { medium: "unknown", host: null };
  }
}

// The path is listed on the public dashboard ("Viewed /usage"): only the site's own pages are
// kept by name. Every other path (the 404 page is tracked too) becomes one fixed label.
export const OTHER_PATH = "/(other)";
function safePath(path: string): string {
  const normalized = path.length > 1 ? path.replace(/\/+$/, "") || "/" : path;
  return KNOWN_PATHS.has(normalized) ? normalized : OTHER_PATH;
}

export function extractUrlPath(rawUrl: string | undefined): string | null {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    return safePath(parsed.pathname || "/");
  } catch {
    return rawUrl.startsWith("/") ? safePath(stripUrlQuery(rawUrl)) : null;
  }
}

/**
 * The page sanitizes a search before tracking it, but anyone can post to the collector, so the
 * collector applies the same rules again and stricter: lowercase, single spaces, and "[redacted]"
 * for anything that looks personal (e-mail, URL, long number) or uses characters a search of the
 * cheat sheet doesn't need. Search terms are listed on the public dashboard.
 */
export function sanitizeStoredSearchTerm(raw: string): string {
  const term = raw.trim().replace(/\s+/g, " ").toLowerCase();
  if (term === REDACTED_SEARCH_TERM) return term;
  if (
    term.length === 0 ||
    term.length > 48 ||
    term.includes("@") ||
    /https?:\/\//.test(term) ||
    /[0-9]{9,}/.test(term) ||
    !/^[a-z0-9 _:.=,+-]+$/.test(term)
  ) {
    return REDACTED_SEARCH_TERM;
  }
  return term;
}

export async function computeEphemeralSessionHash(
  eventDate: string,
  ipSeed: string,
  userAgent: string,
  salt: string = ""
): Promise<string> {
  const input = `${eventDate}|${salt}|${ipSeed}|${userAgent.slice(0, 80)}`;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  const bytes = new Uint8Array(digest);
  let hex = "";
  for (let i = 0; i < 8; i += 1) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex;
}

function parseIntOrNull(val: string | undefined): number | null {
  if (!val || !/^-?\d+$/.test(val)) return null;
  return Number(val);
}

export function makeBadRow(
  collectorIso: string,
  eventDate: string,
  failureType: BadEventRow["failure_type"],
  schemaKey: string | null,
  errors: string[],
  rawPayload: Record<string, string>
): BadEventRow {
  const sanitized: Record<string, string> = {};
  for (const [k, v] of Object.entries(rawPayload)) {
    if (k.toLowerCase() === "ip") continue;
    // The page URL carries the visitor's search (?q=) and a referrer can carry anything.
    sanitized[k] = k === "url" || k === "refr" ? stripUrlQuery(v) : v;
  }
  const storedErrors = errors.slice(0, MAX_STORED_ERRORS).map((error) => error.slice(0, MAX_ERROR_CHARS));
  if (errors.length > MAX_STORED_ERRORS) {
    storedErrors.push(`… and ${errors.length - MAX_STORED_ERRORS} more errors`);
  }
  return {
    id: crypto.randomUUID(),
    collector_tstamp: collectorIso,
    event_date: eventDate,
    failure_type: failureType,
    schema_key: publishableSchemaKey(schemaKey),
    error_summary: (errors[0] || "Unknown validation error").slice(0, MAX_ERROR_CHARS),
    errors_json: JSON.stringify(storedErrors),
    raw_payload_snippet: JSON.stringify(sanitized).slice(0, 900),
  };
}

function decodeJsonField(
  raw: Record<string, string>,
  b64Key: string,
  plainKey: string
): { present: boolean; ok: true; value: unknown } | { present: true; ok: false; error: string } {
  if (raw[b64Key]) {
    try {
      const text = decodeBase64UrlUtf8(raw[b64Key]);
      return { present: true, ok: true, value: JSON.parse(text) };
    } catch {
      return { present: true, ok: false, error: `Failed to Base64URL-decode or JSON-parse '${b64Key}'` };
    }
  }
  if (raw[plainKey]) {
    try {
      return { present: true, ok: true, value: JSON.parse(raw[plainKey]) };
    } catch {
      return { present: true, ok: false, error: `Failed to JSON-parse '${plainKey}'` };
    }
  }
  return { present: false, ok: true, value: null };
}

export async function processTP2Event(
  raw: Record<string, string>,
  ctx: EdgeRequestContext
): Promise<ProcessEventResult> {
  if (raw.aid !== ALLOWED_APP_ID) {
    return {
      ok: false,
      rejected: true,
      error: `Rejected event with foreign or missing app_id 'aid': ${raw.aid ?? "missing"} (expected '${ALLOWED_APP_ID}')`,
    };
  }

  const collectorIso = safeIsoFromMs(ctx.collectorTstampMs, Date.now());
  const eventDate = collectorIso.slice(0, 10);

  const eventType = raw.e;
  if (!eventType || !ALLOWED_EVENT_TYPES.has(eventType)) {
    return {
      ok: false,
      bad: makeBadRow(
        collectorIso,
        eventDate,
        "adapter_failures",
        null,
        ["Invalid or missing Snowplow event type 'e'"],
        raw
      ),
    };
  }

  const eventId = raw.eid && UUID_REGEX.test(raw.eid) ? raw.eid : crypto.randomUUID();

  let unstructEvent: SelfDescribingJson | null = null;
  let eventVendor: string | null = "com.snowplowanalytics.snowplow";
  let eventName: string | null =
    eventType === "pv"
      ? "page_view"
      : eventType === "pp"
        ? "page_ping"
        : eventType;
  let eventFormat: string | null = "jsonschema";
  let eventVersion: string | null = "1-0-0";
  let schemaUri: string | null = null;

  if (eventType === "ue") {
    const decoded = decodeJsonField(raw, "ue_px", "ue_pr");
    if (!decoded.present) {
      return {
        ok: false,
        bad: makeBadRow(
          collectorIso,
          eventDate,
          "schema_violations",
          null,
          ["Self-describing event (e=ue) requires 'ue_px' or 'ue_pr' payload"],
          raw
        ),
      };
    }
    if (!decoded.ok) {
      return {
        ok: false,
        bad: makeBadRow(collectorIso, eventDate, "adapter_failures", null, [decoded.error], raw),
      };
    }

    const envelope = decoded.value as Record<string, unknown>;
    if (
      !envelope ||
      typeof envelope !== "object" ||
      Array.isArray(envelope) ||
      typeof envelope.schema !== "string" ||
      !UNSTRUCT_ENVELOPE_REGEX.test(envelope.schema)
    ) {
      return {
        ok: false,
        bad: makeBadRow(
          collectorIso,
          eventDate,
          "schema_violations",
          !Array.isArray(envelope) && typeof envelope?.schema === "string"
            ? envelope.schema
            : null,
          ["Self-describing envelope must match unstruct_event/jsonschema/1-0-*"],
          raw
        ),
      };
    }

    const validation = validateSelfDescribingJson(envelope.data, "event");
    if (!validation.valid || !validation.parsedUri) {
      const innerSchema =
        envelope.data && typeof envelope.data === "object" && !Array.isArray(envelope.data)
          ? String((envelope.data as Record<string, unknown>).schema || "")
          : null;
      return {
        ok: false,
        bad: makeBadRow(
          collectorIso,
          eventDate,
          "schema_violations",
          innerSchema || null,
          validation.errors,
          raw
        ),
      };
    }

    const validatedEvent = envelope.data as SelfDescribingJson;
    unstructEvent = { schema: validatedEvent.schema, data: validatedEvent.data };
    eventVendor = validation.parsedUri.vendor;
    eventName = validation.parsedUri.name;
    eventFormat = validation.parsedUri.format;
    eventVersion = validation.parsedUri.version;
    schemaUri = validation.parsedUri.uri;

    // Sanitize the search term before anything is stored, the JSON copy of the event included.
    if (eventVendor === "digital.hermann" && eventName === "cheatsheet_search") {
      unstructEvent = {
        schema: unstructEvent.schema,
        data: {
          ...unstructEvent.data,
          search_term: sanitizeStoredSearchTerm(String(unstructEvent.data.search_term ?? "")),
        },
      };
    }
  }

  const validatedContexts: SelfDescribingJson[] = [];
  const decodedCtx = decodeJsonField(raw, "cx", "co");
  if (!decodedCtx.ok) {
    return {
      ok: false,
      bad: makeBadRow(collectorIso, eventDate, "adapter_failures", null, [decodedCtx.error], raw),
    };
  }
  // A `cx`/`co` that decodes to null is a malformed envelope, not "no entities".
  if (decodedCtx.present) {
    const ctxEnvelope = decodedCtx.value as Record<string, unknown>;
    if (
      !ctxEnvelope ||
      typeof ctxEnvelope !== "object" ||
      Array.isArray(ctxEnvelope) ||
      typeof ctxEnvelope.schema !== "string" ||
      !CONTEXTS_ENVELOPE_REGEX.test(ctxEnvelope.schema) ||
      !Array.isArray(ctxEnvelope.data) ||
      ctxEnvelope.data.length === 0
    ) {
      return {
        ok: false,
        bad: makeBadRow(
          collectorIso,
          eventDate,
          "schema_violations",
          !Array.isArray(ctxEnvelope) && typeof ctxEnvelope?.schema === "string"
            ? ctxEnvelope.schema
            : null,
          ["Contexts envelope must match contexts/jsonschema/1-0-* with a non-empty data array"],
          raw
        ),
      };
    }

    for (const item of ctxEnvelope.data) {
      const check = validateSelfDescribingJson(item, "entity");
      if (!check.valid) {
        const itemSchema =
          item && typeof item === "object" && !Array.isArray(item)
            ? String((item as Record<string, unknown>).schema || "")
            : null;
        return {
          ok: false,
          bad: makeBadRow(
            collectorIso,
            eventDate,
            "schema_violations",
            itemSchema || null,
            check.errors,
            raw
          ),
        };
      }
      const entity = item as SelfDescribingJson;
      validatedContexts.push({ schema: entity.schema, data: entity.data });
    }
  }

  const unstructEventJson = unstructEvent ? JSON.stringify(unstructEvent) : null;
  const contextsJson = validatedContexts.length > 0 ? JSON.stringify(validatedContexts) : null;
  if (
    (unstructEventJson !== null && unstructEventJson.length > MAX_STORED_JSON_CHARS) ||
    (contextsJson !== null && contextsJson.length > MAX_STORED_JSON_CHARS)
  ) {
    return {
      ok: false,
      bad: makeBadRow(
        collectorIso,
        eventDate,
        "schema_violations",
        schemaUri,
        [`Self-describing event or entities exceed the stored size limit of ${MAX_STORED_JSON_CHARS} characters`],
        raw
      ),
    };
  }

  const timestamps = computeDerivedTimestamp(ctx.collectorTstampMs, raw.dtm, raw.stm);
  const derivedEventDate = timestamps.derivedIso.slice(0, 10);
  const ua = parseUserAgent(ctx.userAgent);
  const refr = parseReferer(raw.refr, ctx.host);

  let ctxView: string | null = null;
  let ctxTheme: string | null = null;
  let ctxCheatsheetVersion: string | null = null;

  for (const entity of validatedContexts) {
    const parsed = parseIgluUri(entity.schema);
    if (parsed?.vendor === "digital.hermann" && parsed.name === "cheatsheet_context") {
      ctxView = typeof entity.data.view === "string" ? entity.data.view : null;
      ctxTheme = typeof entity.data.theme === "string" ? entity.data.theme : null;
      ctxCheatsheetVersion =
        typeof entity.data.cheatsheet_version === "string"
          ? entity.data.cheatsheet_version
          : null;
    }
  }

  // The page's tracker sends `sid`, a random id it keeps in memory only: it lasts for one page
  // load and identifies nothing beyond it. Hashing it counts visits without cookies and without
  // the IP address. Senders without a `sid` fall back to the request's seed (see buildEdgeContext).
  const sessionSeed = raw.sid && UUID_REGEX.test(raw.sid) ? `sid:${raw.sid.toLowerCase()}` : ctx.clientIpHashSeed;
  const ephemeralSessionHash = await computeEphemeralSessionHash(
    derivedEventDate,
    sessionSeed,
    ctx.userAgent,
    ctx.sessionHashSalt || ""
  );

  let searchTerm: string | null = null;
  let searchResultCount: number | null = null;
  let searchIsZeroResult: number | null = null;
  let interactionAction: string | null = null;
  let interactionCategory: string | null = null;
  let interactionParameter: string | null = null;
  let interactionCopiedField: string | null = null;
  let bulkAction: string | null = null;

  if (unstructEvent && eventVendor === "digital.hermann") {
    if (eventName === "cheatsheet_search") {
      searchTerm = sanitizeStoredSearchTerm(String(unstructEvent.data.search_term || ""));
      searchResultCount = Number(unstructEvent.data.result_count ?? 0);
      searchIsZeroResult = unstructEvent.data.is_zero_result ? 1 : 0;
    } else if (eventName === "parameter_interaction") {
      interactionAction = String(unstructEvent.data.action || "");
      interactionCategory = String(unstructEvent.data.category_title || "");
      interactionParameter = String(unstructEvent.data.parameter_name || "");
      interactionCopiedField =
        typeof unstructEvent.data.copied_field === "string"
          ? unstructEvent.data.copied_field
          : null;
      if (
        !KNOWN_PARAMETERS.has(interactionParameter) ||
        !KNOWN_CATEGORIES.has(interactionCategory) ||
        (interactionCopiedField !== null && !KNOWN_ROW_LABELS.has(interactionCopiedField))
      ) {
        return {
          ok: false,
          bad: makeBadRow(
            collectorIso,
            eventDate,
            "enrichment_failures",
            schemaUri,
            ["parameter_interaction names a parameter, category or field that is not on the cheat sheet"],
            raw
          ),
        };
      }
    } else if (eventName === "bulk_action") {
      bulkAction = String(unstructEvent.data.action || "");
    }
  }

  const row: AtomicEventRow = {
    event_id: eventId,
    collector_tstamp: collectorIso,
    dvce_created_tstamp: timestamps.dvceCreatedIso,
    dvce_sent_tstamp: timestamps.dvceSentIso,
    derived_tstamp: timestamps.derivedIso,
    event_date: derivedEventDate,
    app_id: ALLOWED_APP_ID,
    platform: (raw.p || "web").slice(0, 16),
    v_tracker: raw.tv ? raw.tv.slice(0, 64) : null,
    v_collector: COLLECTOR_VERSION,
    v_etl: ETL_VERSION,
    event: eventType,
    event_vendor: eventVendor,
    event_name: eventName,
    event_format: eventFormat,
    event_version: eventVersion,
    schema_uri: schemaUri,
    page_urlpath: extractUrlPath(raw.url),
    page_title: raw.page ? raw.page.slice(0, 128) : null,
    refr_medium: refr.medium,
    refr_urlhost: refr.host,
    geo_country: ctx.country || "XX",
    geo_continent: ctx.continent || "XX",
    geo_timezone: ctx.timezone,
    br_family: ua.brFamily,
    os_family: ua.osFamily,
    dvce_type: ua.dvceType,
    ephemeral_session_hash: ephemeralSessionHash,
    pp_xoffset_min: parseIntOrNull(raw.pp_mix),
    pp_xoffset_max: parseIntOrNull(raw.pp_max),
    pp_yoffset_min: parseIntOrNull(raw.pp_miy),
    pp_yoffset_max: parseIntOrNull(raw.pp_may),
    search_term: searchTerm,
    search_result_count: searchResultCount,
    search_is_zero_result: searchIsZeroResult,
    interaction_action: interactionAction,
    interaction_category: interactionCategory,
    interaction_parameter: interactionParameter,
    interaction_copied_field: interactionCopiedField,
    bulk_action: bulkAction,
    ctx_view: ctxView,
    ctx_theme: ctxTheme,
    ctx_cheatsheet_version: ctxCheatsheetVersion,
    unstruct_event_json: unstructEventJson,
    contexts_json: contextsJson,
  };

  return { ok: true, row };
}
