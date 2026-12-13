export const MAX_PAYLOAD_BYTES = 64 * 1024;
export const MAX_BATCH_EVENTS = 25;
export const ALLOWED_APP_ID = "snowplow-cheatsheet";

const IGLU_URI_SHAPE = /^iglu:[a-zA-Z0-9._-]+\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_-]+\/[0-9]+-[0-9]+-[0-9]+$/;

// A schema key is shown on the public dashboard: keep it only if it looks like a schema URI of
// sane length, so it cannot carry free text.
export function safeSchemaKey(schema: string | null | undefined): string | null {
  return typeof schema === "string" && schema.length <= 200 && IGLU_URI_SHAPE.test(schema) ? schema : null;
}

// Query strings and fragments can hold what a visitor typed (the page keeps its search in ?q=)
// or tokens of the referring page: only origin and path are ever stored.
export function stripUrlQuery(url: string): string {
  const cut = url.search(/[?#]/);
  return cut === -1 ? url : url.slice(0, cut);
}

const PAYLOAD_DATA_SCHEMA_REGEX =
  /^iglu:com\.snowplowanalytics\.snowplow\/payload_data\/jsonschema\/1-0-(0|[1-9][0-9]{0,2})$/;

export function sanitizeRawSnippet(rawText: string, maxLength: number = 600): string {
  return rawText
    .replace(/"ip"\s*:\s*(?:"(?:\\.|[^"\\])*"|[^,}\]\s]+)/gi, '"ip":"[stripped]"')
    // From "?" or "#" to the end of the JSON string it is in: also for URLs with spaces,
    // escaped slashes or no scheme. A snippet is for debugging; losing "?" in other text is fine.
    .replace(/[?#](?:\\.|[^"\\])*/g, "")
    .slice(0, maxLength);
}

/**
 * The snippet kept with a bad event when the body was valid JSON: built from the parsed values,
 * so no encoding of a URL (escaped slashes, \u escapes) gets a query string past the cut.
 */
function snippetFromParsed(parsed: Record<string, unknown>, maxLength: number = 600): string {
  const cleanEvent = (event: unknown): unknown => {
    if (!event || typeof event !== "object" || Array.isArray(event)) return typeof event;
    const clean: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(event as Record<string, unknown>)) {
      if (key.toLowerCase() === "ip") continue;
      clean[key] = (key === "url" || key === "refr") && typeof value === "string" ? stripUrlQuery(value) : value;
    }
    return clean;
  };
  const data = Array.isArray(parsed.data) ? parsed.data.slice(0, 3).map(cleanEvent) : typeof parsed.data;
  return JSON.stringify({ schema: safeSchemaKey(typeof parsed.schema === "string" ? parsed.schema : null), data }).slice(
    0,
    maxLength
  );
}

export interface TP2ParseResult {
  ok: true;
  events: Record<string, string>[];
}

export interface TP2ParseFailure {
  ok: false;
  error: string;
  schemaKey: string | null;
  snippet: string;
  // True when the body is a batch whose every event carries this site's app id. Only such a
  // failure is stored as a bad event; anything else is refused without a database write.
  attributable: boolean;
}

function isAttributable(parsed: unknown): boolean {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return false;
  const data = (parsed as Record<string, unknown>).data;
  return (
    Array.isArray(data) &&
    data.length > 0 &&
    data.every(
      (event) =>
        event !== null &&
        typeof event === "object" &&
        !Array.isArray(event) &&
        (event as Record<string, unknown>).aid === ALLOWED_APP_ID
    )
  );
}

export function decodeBase64UrlUtf8(encoded: string): string {
  const normalized = encoded.replace(/-/g, "+").replace(/_/g, "/");
  const padding = normalized.length % 4 === 0 ? "" : "=".repeat(4 - (normalized.length % 4));
  const binary = atob(normalized + padding);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

export function coerceEventMap(raw: unknown): Record<string, string> | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const out: Record<string, string> = Object.create(null);
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (v === undefined || v === null) continue;
    out[k] = typeof v === "string" ? v : String(v);
  }
  return out;
}

export function parseTP2PostBody(rawText: string): TP2ParseResult | TP2ParseFailure {
  let snippet = sanitizeRawSnippet(rawText, 600);
  if (rawText.length === 0) {
    return {
      ok: false,
      error: "Empty POST body; expected Snowplow payload_data JSON",
      schemaKey: null,
      snippet,
      attributable: false,
    };
  }
  if (rawText.length > MAX_PAYLOAD_BYTES) {
    return {
      ok: false,
      error: `Payload size ${rawText.length} exceeds limit of ${MAX_PAYLOAD_BYTES} bytes`,
      schemaKey: null,
      snippet,
      attributable: false,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return {
      ok: false,
      error: "Invalid JSON body on Tracker Protocol v2 endpoint",
      schemaKey: null,
      snippet,
      attributable: false,
    };
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {
      ok: false,
      error: "TP2 body must be a JSON object matching payload_data schema",
      schemaKey: null,
      snippet,
      attributable: false,
    };
  }

  const envelope = parsed as Record<string, unknown>;
  const attributable = isAttributable(parsed);
  snippet = snippetFromParsed(envelope);
  const schema = typeof envelope.schema === "string" ? envelope.schema : null;
  if (!schema || !PAYLOAD_DATA_SCHEMA_REGEX.test(schema)) {
    return {
      ok: false,
      error: "Unexpected or missing TP2 envelope schema (expected payload_data/jsonschema/1-0-4)",
      schemaKey: safeSchemaKey(schema),
      snippet,
      attributable,
    };
  }

  if (!Array.isArray(envelope.data) || envelope.data.length === 0) {
    return {
      ok: false,
      error: "TP2 payload_data.data must be a non-empty array of event maps",
      schemaKey: safeSchemaKey(schema),
      snippet,
      attributable,
    };
  }

  if (envelope.data.length > MAX_BATCH_EVENTS) {
    return {
      ok: false,
      error: `Batch size ${envelope.data.length} exceeds max ${MAX_BATCH_EVENTS} events per request`,
      schemaKey: safeSchemaKey(schema),
      snippet,
      attributable,
    };
  }

  const events: Record<string, string>[] = [];
  for (let i = 0; i < envelope.data.length; i += 1) {
    const map = coerceEventMap(envelope.data[i]);
    if (!map) {
      return {
        ok: false,
        error: `payload_data.data[${i}] is not a valid key/value event object`,
        schemaKey: safeSchemaKey(schema),
        snippet,
        attributable,
      };
    }
    events.push(map);
  }

  return { ok: true, events };
}

export function parseTP2GetQuery(url: URL): TP2ParseResult | TP2ParseFailure {
  const event: Record<string, string> = Object.create(null);
  url.searchParams.forEach((value, key) => {
    event[key] = value;
  });

  if (Object.keys(event).length === 0) {
    const safeParams = new URLSearchParams(url.searchParams);
    safeParams.delete("ip");
    const safeSearch = safeParams.toString();
    return {
      ok: false,
      error: "Empty querystring on GET /i Snowplow pixel endpoint",
      schemaKey: null,
      snippet: safeSearch ? `${url.pathname}?${safeSearch}` : url.pathname,
      attributable: false,
    };
  }

  return { ok: true, events: [event] };
}
