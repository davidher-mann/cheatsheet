import { queryUsageOverview } from "./analytics.ts";
import { makeBadRow, processTP2Event, type EdgeRequestContext } from "./enrich.ts";
import { runHourlyRollupAndRetention } from "./rollup.ts";
import { persistEvents, readOverviewCache, writeOverviewCache } from "./storage.ts";
import { MAX_PAYLOAD_BYTES, parseTP2GetQuery, parseTP2PostBody } from "./tp2.ts";
import { publishableSchemaKey } from "./iglu.ts";
import type { AtomicEventRow, BadEventRow, Env } from "./types.ts";

// 1x1 transparent GIF for Snowplow GET /i pixel compatibility
const TRANSPARENT_GIF = new Uint8Array([
  71, 73, 70, 56, 57, 97, 1, 0, 1, 0, 128, 0, 0, 255, 255, 255, 0, 0, 0, 33, 249,
  4, 1, 0, 0, 0, 0, 44, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 68, 1, 0, 59,
]);

const OVERVIEW_CACHE_TTL_MS = 30_000;
const FRESH_COOLDOWN_MS = 5_000;

/**
 * Throttles the public write endpoints per client. The IP address is only the key of Cloudflare's
 * rate limiter for this request: it is not stored and not part of any event. Without the binding
 * (unit tests) nothing is throttled.
 */
async function isRateLimited(request: Request, env: Env): Promise<boolean> {
  const limiter = env.COLLECTOR_RATE_LIMIT as RateLimit | undefined;
  if (!limiter) {
    return false;
  }
  const key = request.headers.get("CF-Connecting-IP") || "unknown";
  try {
    const { success } = await limiter.limit({ key });
    return !success;
  } catch {
    // A failing limiter must not take the collector down with it.
    return false;
  }
}

function rateLimitedResponse(headers: Headers): Response {
  headers.set("Retry-After", "60");
  headers.set("Cache-Control", "no-store");
  return jsonResponse({ accepted: 0, quarantined: 0, error: "Too many requests" }, 429, headers);
}

// The same body for the caller, but never kept by the browser: a "fresh" answer must not be reused.
function uncached(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "no-store");
  return new Response(response.body, { status: response.status, headers });
}

function isSameOriginRequest(request: Request, url: URL): boolean {
  const origin = request.headers.get("Origin");
  if (origin && origin !== url.origin) {
    return false;
  }
  const secFetchSite = request.headers.get("Sec-Fetch-Site");
  if (secFetchSite === "cross-site") {
    return false;
  }
  return true;
}

function isOriginAllowed(origin: string, url: URL, env: Env): boolean {
  if (origin === url.origin) {
    return true;
  }
  if (!env.ALLOWED_ORIGINS) {
    return false;
  }
  const allowed = env.ALLOWED_ORIGINS.split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  return allowed.includes(origin);
}

function corsHeaders(request: Request, url: URL, env: Env): Headers {
  const origin = request.headers.get("Origin");
  const headers = new Headers();
  if (origin) {
    headers.set("Vary", "Origin");
    if (isOriginAllowed(origin, url, env)) {
      headers.set("Access-Control-Allow-Origin", origin);
      headers.set("Access-Control-Allow-Credentials", "true");
      headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      headers.set(
        "Access-Control-Allow-Headers",
        origin === url.origin
          ? "Content-Type, SP-Anonymous, X-Snowplow-Debug"
          : "Content-Type, SP-Anonymous"
      );
      headers.set("Access-Control-Max-Age", "86400");
    }
  } else {
    headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    headers.set("Access-Control-Allow-Headers", "Content-Type, SP-Anonymous, X-Snowplow-Debug");
    headers.set("Access-Control-Max-Age", "86400");
  }
  return headers;
}

function jsonResponse(
  body: unknown,
  status: number = 200,
  extraHeaders?: Headers | Record<string, string>
): Response {
  const headers = extraHeaders instanceof Headers
    ? new Headers(extraHeaders)
    : new Headers(extraHeaders);
  headers.set("Content-Type", "application/json; charset=UTF-8");
  return new Response(JSON.stringify(body), { status, headers });
}

async function readBoundedText(request: Request, maxBytes: number): Promise<string | null> {
  const contentLength = request.headers.get("Content-Length");
  if (contentLength && Number(contentLength) > maxBytes) {
    return null;
  }
  if (!request.body) {
    return "";
  }
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  }

  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(combined);
}

function buildEdgeContext(request: Request, url: URL, env: Env): EdgeRequestContext {
  const cf = (request as Request & { cf?: IncomingRequestCfProperties }).cf;
  const serverAnonymised = request.headers.get("SP-Anonymous") !== null;
  // SESSION_HASH_SALT is a required secret, but in local development it can be absent at runtime.
  // Without a salt the IP address never enters the hash: senders without a `sid` are then counted
  // per user agent and day instead of per IP.
  const salt = env.SESSION_HASH_SALT || "";
  const ipSeed = serverAnonymised || !salt
    ? "sp-anonymous"
    : request.headers.get("CF-Connecting-IP") || request.headers.get("X-Forwarded-For") || "local";

  return {
    collectorTstampMs: Date.now(),
    userAgent: request.headers.get("User-Agent") || "",
    country: typeof cf?.country === "string" ? cf.country : "XX",
    continent: typeof cf?.continent === "string" ? cf.continent : "XX",
    timezone: typeof cf?.timezone === "string" ? cf.timezone : null,
    clientIpHashSeed: ipSeed,
    sessionHashSalt: salt,
    host: url.hostname,
  };
}

function isCollectorPostPath(pathname: string): boolean {
  return pathname === "/t/v2" || pathname === "/com.snowplowanalytics.snowplow/tp2";
}

function isCollectorNamespace(pathname: string): boolean {
  return (
    pathname === "/i" ||
    pathname === "/t" ||
    pathname.startsWith("/t/") ||
    pathname === "/com.snowplowanalytics.snowplow" ||
    pathname.startsWith("/com.snowplowanalytics.snowplow/")
  );
}

function isApiNamespace(pathname: string): boolean {
  return pathname === "/api" || pathname.startsWith("/api/");
}

function normalizeWindowDays(rawParam: string | null): 7 | 30 | 90 {
  const parsed = Number(rawParam || "30");
  if (parsed === 7) return 7;
  if (parsed === 90) return 90;
  return 30;
}

async function handleCollectorPost(
  request: Request,
  url: URL,
  env: Env
): Promise<Response> {
  const headers = corsHeaders(request, url, env);
  headers.set("Content-Type", "application/json; charset=UTF-8");
  headers.set("Cache-Control", "no-store");

  const debugMode =
    isSameOriginRequest(request, url) && request.headers.get("X-Snowplow-Debug") === "1";

  if (await isRateLimited(request, env)) {
    return rateLimitedResponse(headers);
  }

  const rawText = await readBoundedText(request, MAX_PAYLOAD_BYTES);
  if (rawText === null) {
    return new Response(
      JSON.stringify({ ok: false, error: `Payload exceeds ${MAX_PAYLOAD_BYTES} bytes` }),
      { status: 413, headers }
    );
  }

  const collectorIso = new Date().toISOString();
  const eventDate = collectorIso.slice(0, 10);
  const parsed = parseTP2PostBody(rawText);

  if (!parsed.ok) {
    // Only a batch that carries this site's app id is worth a bad-event row. Anything else
    // (garbage, an empty body, other apps' events) is refused without a database write.
    if (!parsed.attributable) {
      console.warn(JSON.stringify({ level: "warn", event: "tp2_unattributable_rejected", error: parsed.error }));
      return new Response(
        JSON.stringify({ accepted: 0, quarantined: 0, error: "Not a Tracker Protocol payload for this site" }),
        { status: 400, headers }
      );
    }
    const badRow: BadEventRow = {
      id: crypto.randomUUID(),
      collector_tstamp: collectorIso,
      event_date: eventDate,
      failure_type: "adapter_failures",
      schema_key: publishableSchemaKey(parsed.schemaKey),
      error_summary: parsed.error,
      errors_json: JSON.stringify([parsed.error]),
      raw_payload_snippet: parsed.snippet,
    };
    await persistEvents(env.DB, [], [badRow]);
    console.warn(JSON.stringify({ level: "warn", event: "tp2_adapter_failure", error: parsed.error }));
    const payload = debugMode
      ? { accepted: 0, quarantined: 1, errors: [parsed.error], badIds: [badRow.id] }
      : { accepted: 0, quarantined: 1 };
    return new Response(JSON.stringify(payload), { status: 200, headers });
  }

  const edgeCtx = buildEdgeContext(request, url, env);
  const goodRows: AtomicEventRow[] = [];
  const badRows: BadEventRow[] = [];
  let rejectedCount = 0;

  for (const eventMap of parsed.events) {
    try {
      const outcome = await processTP2Event(eventMap, edgeCtx);
      if (outcome.ok) {
        goodRows.push(outcome.row);
      } else if (outcome.rejected) {
        rejectedCount += 1;
      } else {
        badRows.push(outcome.bad);
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Unexpected per-event enrichment failure";
      console.error(JSON.stringify({ level: "error", event: "tp2_event_isolated_error", message: msg }));
      badRows.push(
        makeBadRow(collectorIso, eventDate, "enrichment_failures", null, [msg], eventMap)
      );
    }
  }

  if (goodRows.length === 0 && badRows.length === 0 && rejectedCount > 0) {
    console.warn(
      JSON.stringify({ level: "warn", event: "tp2_foreign_aid_rejected", rejected: rejectedCount })
    );
    return new Response(
      JSON.stringify({
        accepted: 0,
        quarantined: 0,
        rejected: rejectedCount,
        error: "Foreign or missing app_id (aid) rejected",
      }),
      { status: 403, headers }
    );
  }

  await persistEvents(env.DB, goodRows, badRows);
  console.log(
    JSON.stringify({
      level: "info",
      event: "tp2_batch_ingested",
      accepted: goodRows.length,
      quarantined: badRows.length,
      rejected: rejectedCount,
    })
  );

  // Snowplow collectors always return 200 OK after accepting a batch (bad events are quarantined, not retried by tracker)
  const responsePayload = debugMode
    ? {
        accepted: goodRows.length,
        quarantined: badRows.length,
        ...(rejectedCount > 0 ? { rejected: rejectedCount } : {}),
        errors: badRows.map((b) => b.error_summary),
        eventIds: goodRows.map((g) => g.event_id),
        badIds: badRows.map((b) => b.id),
      }
    : {
        accepted: goodRows.length,
        quarantined: badRows.length,
        ...(rejectedCount > 0 ? { rejected: rejectedCount } : {}),
      };

  return new Response(JSON.stringify(responsePayload), { status: 200, headers });
}

async function handleCollectorGetPixel(
  request: Request,
  url: URL,
  env: Env
): Promise<Response> {
  const headers = corsHeaders(request, url, env);
  if (await isRateLimited(request, env)) {
    return rateLimitedResponse(headers);
  }
  const parsed = parseTP2GetQuery(url);

  if (parsed.ok) {
    const edgeCtx = buildEdgeContext(request, url, env);
    try {
      const outcome = await processTP2Event(parsed.events[0], edgeCtx);
      if (outcome.ok) {
        await persistEvents(env.DB, [outcome.row], []);
      } else if (outcome.rejected) {
        headers.set("Cache-Control", "no-store");
        return jsonResponse({ error: outcome.error }, 403, headers);
      } else {
        await persistEvents(env.DB, [], [outcome.bad]);
      }
    } catch (error) {
      const collectorIso = new Date().toISOString();
      const msg = error instanceof Error ? error.message : "Unexpected pixel enrichment failure";
      await persistEvents(
        env.DB,
        [],
        [makeBadRow(collectorIso, collectorIso.slice(0, 10), "enrichment_failures", null, [msg], parsed.events[0])]
      );
    }
  }

  headers.set("Content-Type", "image/gif");
  headers.set("Cache-Control", "no-store, no-cache, must-revalidate");
  return new Response(TRANSPARENT_GIF, { status: 200, headers });
}

function overviewJsonResponse(payloadJson: string, cachedAtMs: number): Response {
  return new Response(payloadJson, {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=UTF-8",
      "Cache-Control": "public, max-age=30, s-maxage=30",
      "X-Cached-At": String(cachedAtMs),
    },
  });
}

async function handleUsageOverview(
  request: Request,
  url: URL,
  env: Env,
  ctx: ExecutionContext
): Promise<Response> {
  const windowDays = normalizeWindowDays(url.searchParams.get("days"));
  const wantsFresh =
    url.searchParams.get("fresh") === "1" && isSameOriginRequest(request, url);
  const nowMs = Date.now();

  const cache = typeof caches !== "undefined" ? (caches as unknown as { default?: Cache }).default : undefined;
  const cacheKey = new Request(`${url.origin}/api/usage/overview?days=${windowDays}`, { method: "GET" });

  // Tier 1: Cloudflare Cache API (zero D1 reads on custom domains; no-op on *.workers.dev).
  if (cache) {
    const cached = await cache.match(cacheKey);
    if (cached) {
      if (!wantsFresh) {
        return cached;
      }
      const cachedAt = Number(cached.headers.get("X-Cached-At") || "0");
      if (cachedAt > 0 && nowMs - cachedAt < FRESH_COOLDOWN_MS) {
        return uncached(cached);
      }
    }
  }

  // Tier 2: D1 overview_cache (1-row PK lookup). Protects D1 on *.workers.dev where
  // caches.default is disabled and enforces the 30s TTL / 5s fresh cooldown across PoPs.
  const dbCached = await readOverviewCache(env.DB, windowDays);
  if (dbCached && dbCached.cachedAtMs > 0) {
    const ageMs = nowMs - dbCached.cachedAtMs;
    const maxAgeMs = wantsFresh ? FRESH_COOLDOWN_MS : OVERVIEW_CACHE_TTL_MS;
    if (ageMs >= 0 && ageMs < maxAgeMs) {
      const response = overviewJsonResponse(dbCached.payloadJson, dbCached.cachedAtMs);
      if (cache) {
        ctx.waitUntil(cache.put(cacheKey, response.clone()));
      }
      return wantsFresh ? uncached(response) : response;
    }
  }

  const overview = await queryUsageOverview(env.DB, windowDays, nowMs);
  const payloadJson = JSON.stringify(overview);
  await writeOverviewCache(env.DB, windowDays, nowMs, payloadJson);

  const response = overviewJsonResponse(payloadJson, nowMs);
  if (cache) {
    ctx.waitUntil(cache.put(cacheKey, response.clone()));
  }

  // The edge and D1 keep the 30-second copy for everyone else; whoever asked for fresh numbers gets
  // an answer the browser won't reuse, or a second "Refresh" would show the first one again.
  return wantsFresh ? uncached(response) : response;
}

async function handleHealth(env: Env): Promise<Response> {
  try {
    await env.DB.prepare("SELECT 1 AS ok").first();
    return jsonResponse(
      {
        status: "ok",
        collector: "cf-worker-tp2-1.0.0",
        storage: "cloudflare-d1-sqlite",
        database: "ok",
        timestamp: new Date().toISOString(),
      },
      200,
      { "Cache-Control": "no-store" }
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Database check failed";
    console.error(JSON.stringify({ level: "error", event: "health_check_failed", message }));
    return jsonResponse(
      {
        status: "degraded",
        collector: "cf-worker-tp2-1.0.0",
        storage: "cloudflare-d1-sqlite",
        database: "error",
        timestamp: new Date().toISOString(),
      },
      503,
      { "Cache-Control": "no-store" }
    );
  }
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    // CORS preflight for Snowplow TP2 endpoints
    if (request.method === "OPTIONS" && (isCollectorPostPath(pathname) || pathname === "/i")) {
      return new Response(null, { status: 204, headers: corsHeaders(request, url, env) });
    }

    try {
      if (isCollectorPostPath(pathname)) {
        if (request.method !== "POST") {
          const headers = corsHeaders(request, url, env);
          headers.set("Allow", "POST, OPTIONS");
          return jsonResponse({ error: "Method not allowed" }, 405, headers);
        }
        return await handleCollectorPost(request, url, env);
      }

      if (pathname === "/i") {
        if (request.method !== "GET") {
          const headers = corsHeaders(request, url, env);
          headers.set("Allow", "GET, OPTIONS");
          return jsonResponse({ error: "Method not allowed" }, 405, headers);
        }
        return await handleCollectorGetPixel(request, url, env);
      }

      if (pathname === "/api/usage/overview") {
        if (request.method !== "GET") {
          return jsonResponse({ error: "Method not allowed" }, 405, { Allow: "GET" });
        }
        return await handleUsageOverview(request, url, env, ctx);
      }

      if (pathname === "/api/health") {
        if (request.method !== "GET") {
          return jsonResponse({ error: "Method not allowed" }, 405, { Allow: "GET" });
        }
        return await handleHealth(env);
      }

      if (isCollectorNamespace(pathname)) {
        return jsonResponse(
          { error: "Collector endpoint not found", path: pathname },
          404,
          corsHeaders(request, url, env)
        );
      }

      if (isApiNamespace(pathname)) {
        return jsonResponse({ error: "API endpoint not found", path: pathname }, 404);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Internal Worker error";
      console.error(JSON.stringify({ level: "error", path: pathname, message }));
      const errorHeaders = isCollectorNamespace(pathname)
        ? corsHeaders(request, url, env)
        : undefined;
      return jsonResponse({ error: "Pipeline temporarily unavailable" }, 500, errorHeaders);
    }

    // All other routes serve the static CRA app (with SPA fallback to index.html for /usage)
    return env.ASSETS.fetch(request);
  },

  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(
      runHourlyRollupAndRetention(env.DB)
        .then((result) => {
          console.log(
            JSON.stringify({
              level: "info",
              event: "hourly_rollup_complete",
              cron: controller.cron,
              ...result,
            })
          );
        })
        .catch((error) => {
          console.error(
            JSON.stringify({
              level: "error",
              event: "hourly_rollup_failed",
              cron: controller.cron,
              message: error instanceof Error ? error.message : String(error),
            })
          );
        })
    );
  },
} satisfies ExportedHandler<Env>;
