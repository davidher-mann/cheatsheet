export const MAX_PAYLOAD_BYTES = 64 * 1024;
export const MAX_BATCH_EVENTS = 25;

const PAYLOAD_DATA_SCHEMA_REGEX =
  /^iglu:com\.snowplowanalytics\.snowplow\/payload_data\/jsonschema\/1-0-(0|[1-9][0-9]*)$/;

export function sanitizeRawSnippet(rawText: string, maxLength: number = 600): string {
  return rawText
    .replace(/"ip"\s*:\s*(?:"(?:\\.|[^"\\])*"|[^,}\]\s]+)/gi, '"ip":"[stripped]"')
    .slice(0, maxLength);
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
  const snippet = sanitizeRawSnippet(rawText, 600);
  if (rawText.length === 0) {
    return {
      ok: false,
      error: "Empty POST body; expected Snowplow payload_data JSON",
      schemaKey: null,
      snippet,
    };
  }
  if (rawText.length > MAX_PAYLOAD_BYTES) {
    return {
      ok: false,
      error: `Payload size ${rawText.length} exceeds limit of ${MAX_PAYLOAD_BYTES} bytes`,
      schemaKey: null,
      snippet,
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
    };
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {
      ok: false,
      error: "TP2 body must be a JSON object matching payload_data schema",
      schemaKey: null,
      snippet,
    };
  }

  const envelope = parsed as Record<string, unknown>;
  const schema = typeof envelope.schema === "string" ? envelope.schema : null;
  if (!schema || !PAYLOAD_DATA_SCHEMA_REGEX.test(schema)) {
    return {
      ok: false,
      error: `Unexpected TP2 envelope schema: ${schema ?? "missing"} (expected payload_data/jsonschema/1-0-4)`,
      schemaKey: schema,
      snippet,
    };
  }

  if (!Array.isArray(envelope.data) || envelope.data.length === 0) {
    return {
      ok: false,
      error: "TP2 payload_data.data must be a non-empty array of event maps",
      schemaKey: schema,
      snippet,
    };
  }

  if (envelope.data.length > MAX_BATCH_EVENTS) {
    return {
      ok: false,
      error: `Batch size ${envelope.data.length} exceeds max ${MAX_BATCH_EVENTS} events per request`,
      schemaKey: schema,
      snippet,
    };
  }

  const events: Record<string, string>[] = [];
  for (let i = 0; i < envelope.data.length; i += 1) {
    const map = coerceEventMap(envelope.data[i]);
    if (!map) {
      return {
        ok: false,
        error: `payload_data.data[${i}] is not a valid key/value event object`,
        schemaKey: schema,
        snippet,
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
    };
  }

  return { ok: true, events: [event] };
}
