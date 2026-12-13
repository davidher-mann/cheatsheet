import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  MAX_STORED_JSON_CHARS,
  computeDerivedTimestamp,
  computeEphemeralSessionHash,
  extractUrlPath,
  makeBadRow,
  parseReferer,
  parseUserAgent,
  processTP2Event,
  sanitizeStoredSearchTerm,
} from "../src/enrich.ts";
import { UNREGISTERED_SCHEMA_KEY, parseIgluUri, publishableSchemaKey, validateSelfDescribingJson } from "../src/iglu.ts";
import worker from "../src/index.ts";
import { runHourlyRollupAndRetention } from "../src/rollup.ts";
import { CUSTOM_SCHEMA_URIS, IGLU_SCHEMA_REGISTRY } from "../src/schemaRegistry.ts";
import { MAX_PAYLOAD_BYTES, parseTP2PostBody, sanitizeRawSnippet } from "../src/tp2.ts";
import type { Env, UsageOverviewResponse } from "../src/types.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, "../..");

function b64url(obj: unknown): string {
  return Buffer.from(JSON.stringify(obj), "utf8")
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

/**
 * Lightweight D1Database adapter backed by real in-memory SQLite (`node:sqlite`)
 * so every SQL migration, insert, analytics aggregation, and Cron rollup runs
 * against real SQLite semantics.
 */
function createSqliteD1(): {
  db: D1Database;
  raw: DatabaseSync;
  stats: { batchCalls: number; selectStatements: number };
} {
  const sqlite = new DatabaseSync(":memory:");
  const migrationsDir = resolve(__dirname, "../migrations");
  const migrationFiles = readdirSync(migrationsDir)
    .filter((file) => file.endsWith(".sql"))
    .sort();
  for (const file of migrationFiles) {
    sqlite.exec(readFileSync(resolve(migrationsDir, file), "utf8"));
  }
  const stats = { batchCalls: 0, selectStatements: 0 };

  const isReadStatement = (sql: string): boolean => {
    const stripped = sql.replace(/^\s*(?:--[^\n]*\n\s*)*/g, "").trimStart();
    return /^(SELECT|WITH|PRAGMA|EXPLAIN)\b/i.test(stripped);
  };

  const makeStatement = (sql: string, params: unknown[] = []): D1PreparedStatement => {
    const stmt = {
      __sql: sql,
      bind(...values: unknown[]) {
        return makeStatement(sql, values);
      },
      async first<T = unknown>() {
        stats.selectStatements += 1;
        const prepared = sqlite.prepare(sql);
        const row = prepared.get(...(params as never[]));
        return (row ?? null) as T | null;
      },
      async all<T = unknown>() {
        stats.selectStatements += 1;
        const prepared = sqlite.prepare(sql);
        const results = prepared.all(...(params as never[])) as T[];
        return {
          results,
          success: true,
          meta: {
            duration: 0,
            size_after: 0,
            rows_read: results.length,
            rows_written: 0,
            last_row_id: 0,
            changed_db: false,
            changes: 0,
          },
        };
      },
      async run() {
        const prepared = sqlite.prepare(sql);
        const info = prepared.run(...(params as never[]));
        return {
          results: [],
          success: true,
          meta: {
            duration: 0,
            size_after: 0,
            rows_read: 0,
            rows_written: Number(info.changes || 0),
            last_row_id: Number(info.lastInsertRowid || 0),
            changed_db: Number(info.changes || 0) > 0,
            changes: Number(info.changes || 0),
          },
        };
      },
      async raw() {
        return [];
      },
    };
    return stmt as unknown as D1PreparedStatement;
  };

  const db = {
    prepare(sql: string) {
      return makeStatement(sql);
    },
    async batch(statements: D1PreparedStatement[]) {
      stats.batchCalls += 1;
      const results = [];
      for (const s of statements) {
        const sql = (s as unknown as { __sql?: string }).__sql ?? "";
        results.push(isReadStatement(sql) ? await s.all() : await s.run());
      }
      return results;
    },
    async exec(sql: string) {
      sqlite.exec(sql);
      return { count: 1, duration: 0 };
    },
  } as unknown as D1Database;

  return { db, raw: sqlite, stats };
}

function createTestEnv(db: D1Database, overrides?: Partial<Env>): Env {
  return {
    COLLECTOR_RATE_LIMIT: { limit: async () => ({ success: true }) } as RateLimit,
    DB: db,
    ASSETS: {
      fetch: async () => new Response("<html>SPA</html>", { status: 200 }),
    } as unknown as Fetcher,
    SESSION_HASH_SALT: "test-salt",
    ...overrides,
  };
}

const dummyCtx = {
  waitUntil(promise: Promise<unknown>) {
    promise.catch(() => {});
  },
  passThroughOnException() {},
} as unknown as ExecutionContext;

function makeEdgeCtx(overrides?: Partial<Parameters<typeof processTP2Event>[1]>) {
  return {
    collectorTstampMs: Date.now(),
    userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/131.0.0.0 Safari/537.36",
    country: "DE",
    continent: "EU",
    timezone: "Europe/Berlin",
    clientIpHashSeed: "sp-anonymous",
    sessionHashSalt: "",
    host: "cheatsheet.hermann.digital",
    ...overrides,
  };
}

test("Iglu registry in Worker matches filesystem iglu/schemas/ exactly (zero drift)", () => {
  assert.equal(CUSTOM_SCHEMA_URIS.length, 4);
  for (const uri of CUSTOM_SCHEMA_URIS) {
    const parsed = parseIgluUri(uri);
    assert.ok(parsed, `Failed to parse Iglu URI ${uri}`);
    const filePath = resolve(
      REPO_ROOT,
      "iglu/schemas",
      parsed.vendor,
      parsed.name,
      parsed.format,
      parsed.version
    );
    const onDisk = JSON.parse(readFileSync(filePath, "utf8"));
    assert.deepEqual(
      IGLU_SCHEMA_REGISTRY[uri],
      onDisk,
      `Embedded schema ${uri} drifted from ${filePath}`
    );
  }
});

test("Iglu SchemaVer parser & validator enforce strict SchemaVer, roles, and Unicode code point lengths", () => {
  assert.equal(parseIgluUri("iglu:digital.hermann/test/jsonschema/0-0-0"), null);
  assert.equal(parseIgluUri("iglu:digital.hermann/test/jsonschema/01-0-0"), null);
  assert.equal(parseIgluUri("iglu:digital.hermann/test/jsonschema/1-00-0"), null);
  assert.equal(parseIgluUri("iglu:digital.hermann/test/jsonschema/1-0-01"), null);
  assert.ok(parseIgluUri("iglu:digital.hermann/test/jsonschema/1-0-0"));

  const valid = validateSelfDescribingJson(
    {
      schema: "iglu:digital.hermann/parameter_interaction/jsonschema/1-0-0",
      data: {
        action: "copy_value",
        category_title: "Event parameters",
        parameter_name: "eid",
        subcategory_title: "Event id",
        copied_field: "column_name",
      },
    },
    "event"
  );
  assert.equal(valid.valid, true);
  assert.equal(valid.errors.length, 0);

  // Event vs entity role separation
  const ctxAsEvent = validateSelfDescribingJson(
    {
      schema: "iglu:digital.hermann/cheatsheet_context/jsonschema/1-0-0",
      data: {
        cheatsheet_version: "1.0.0",
        theme: "dark",
        view: "cheatsheet",
        active_filter_length: 0,
        visible_parameter_count: 10,
      },
    },
    "event"
  );
  assert.equal(ctxAsEvent.valid, false);
  assert.ok(ctxAsEvent.errors[0].includes("role mismatch"));

  const eventAsEntity = validateSelfDescribingJson(
    {
      schema: "iglu:digital.hermann/bulk_action/jsonschema/1-0-0",
      data: { action: "expand_all" },
    },
    "entity"
  );
  assert.equal(eventAsEntity.valid, false);
  assert.ok(eventAsEntity.errors[0].includes("role mismatch"));

  // Unicode code points: 48 astral emoji characters = 96 UTF-16 code units, must pass maxLength: 48
  const emojiTerm = "🚀".repeat(48);
  assert.equal(emojiTerm.length, 96);
  const emojiValid = validateSelfDescribingJson(
    {
      schema: "iglu:digital.hermann/cheatsheet_search/jsonschema/1-0-0",
      data: {
        search_term: emojiTerm,
        query_length: 48,
        result_count: 0,
        matching_categories: 0,
        is_zero_result: true,
      },
    },
    "event"
  );
  assert.equal(emojiValid.valid, true);

  const emojiTooLong = validateSelfDescribingJson(
    {
      schema: "iglu:digital.hermann/cheatsheet_search/jsonschema/1-0-0",
      data: {
        search_term: "🚀".repeat(49),
        query_length: 49,
        result_count: 0,
        matching_categories: 0,
        is_zero_result: true,
      },
    },
    "event"
  );
  assert.equal(emojiTooLong.valid, false);

  const invalid = validateSelfDescribingJson({
    schema: "iglu:digital.hermann/parameter_interaction/jsonschema/1-0-0",
    data: {
      action: "invalid_enum",
      category_title: "Event parameters",
      extra_prop: "nope",
    },
  });
  assert.equal(invalid.valid, false);
  assert.ok(invalid.errors.some((e) => e.includes("parameter_name")));
  assert.ok(invalid.errors.some((e) => e.includes("is not in enum")));
  // Validation errors are shown on the public dashboard: they never repeat what the sender wrote.
  assert.ok(!invalid.errors.some((e) => e.includes("invalid_enum")));
  assert.ok(invalid.errors.some((e) => e.includes("additional property")));

  const missingSchema = validateSelfDescribingJson({
    schema: "iglu:digital.hermann/nonexistent/jsonschema/9-9-9",
    data: {},
  });
  assert.equal(missingSchema.valid, false);
  assert.ok(missingSchema.errors[0].includes("Schema resolution failure"));
});

test("TP2 parser validates exact payload_data envelope regex, batch limits, prototype safety, and strips ip", () => {
  const badEnvelope = parseTP2PostBody(JSON.stringify({ schema: "iglu:wrong/1-0-0", data: [{}] }));
  assert.equal(badEnvelope.ok, false);

  // Reject loose prefix matches like 1-0-foo or leading zero 1-0-04
  const loosePrefix = parseTP2PostBody(
    JSON.stringify({
      schema: "iglu:com.snowplowanalytics.snowplow/payload_data/jsonschema/1-0-foo",
      data: [{ e: "pv" }],
    })
  );
  assert.equal(loosePrefix.ok, false);

  const leadingZero = parseTP2PostBody(
    JSON.stringify({
      schema: "iglu:com.snowplowanalytics.snowplow/payload_data/jsonschema/1-0-04",
      data: [{ e: "pv" }],
    })
  );
  assert.equal(leadingZero.ok, false);

  // Malformed JSON strips "ip" from top-level adapter_failures snippet
  const malformedWithIp = parseTP2PostBody('{"ip": "203.0.113.42", broken json');
  assert.equal(malformedWithIp.ok, false);
  if (!malformedWithIp.ok) {
    assert.equal(malformedWithIp.snippet.includes("203.0.113.42"), false);
    assert.ok(malformedWithIp.snippet.includes("[stripped]"));
  }

  const tooMany = parseTP2PostBody(
    JSON.stringify({
      schema: "iglu:com.snowplowanalytics.snowplow/payload_data/jsonschema/1-0-4",
      data: Array.from({ length: 30 }, () => ({ e: "pv" })),
    })
  );
  assert.equal(tooMany.ok, false);

  const ok = parseTP2PostBody(
    JSON.stringify({
      schema: "iglu:com.snowplowanalytics.snowplow/payload_data/jsonschema/1-0-4",
      data: [{ e: "pv", eid: "abc" }],
    })
  );
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.events.length, 1);
    assert.equal(Object.getPrototypeOf(ok.events[0]), null);
  }
});

test("Edge enrichments handle out-of-range timestamps, UA variants, and anchored referer hosts", () => {
  const collectorMs = Date.UTC(2026, 11, 13, 12, 0, 10);
  const dtm = String(collectorMs + 3600_000 - 3000);
  const stm = String(collectorMs + 3600_000);
  const ts = computeDerivedTimestamp(collectorMs, dtm, stm);
  assert.equal(ts.derivedIso, new Date(collectorMs - 3000).toISOString());

  // Out-of-range numeric timestamps must not throw RangeError
  const hugeTs = computeDerivedTimestamp(collectorMs, "99999999999999999999", "88888888888888888888");
  assert.equal(hugeTs.dvceCreatedIso, null);
  assert.equal(hugeTs.dvceSentIso, null);
  assert.equal(hugeTs.derivedIso, new Date(collectorMs).toISOString());

  // UA parsing edge cases (iOS CriOS, FxiOS, EdgiOS, Chromium)
  assert.deepEqual(
    parseUserAgent("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36"),
    { brFamily: "Chrome", osFamily: "macOS", dvceType: "Desktop" }
  );
  assert.deepEqual(
    parseUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 CriOS/131.0.0.0 Mobile/15E148 Safari/604.1"),
    { brFamily: "Chrome", osFamily: "iOS", dvceType: "Mobile" }
  );
  assert.deepEqual(
    parseUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 FxiOS/131.0 Mobile/15E148 Safari/605.1.15"),
    { brFamily: "Firefox", osFamily: "iOS", dvceType: "Mobile" }
  );
  assert.deepEqual(
    parseUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 EdgiOS/131.0.0.0 Mobile/15E148 Safari/605.1.15"),
    { brFamily: "Edge", osFamily: "iOS", dvceType: "Mobile" }
  );
  assert.deepEqual(
    parseUserAgent("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chromium/131.0.0.0 Chrome/131.0.0.0 Safari/537.36"),
    { brFamily: "Chromium", osFamily: "Linux", dvceType: "Desktop" }
  );

  // Anchored referer matching: avoid false positives for box.com, netflix.com, notgoogle.com
  assert.equal(parseReferer("https://box.com/file/123", "cheatsheet.hermann.digital").medium, "referral");
  assert.equal(parseReferer("https://www.netflix.com/watch/1", "cheatsheet.hermann.digital").medium, "referral");
  assert.equal(parseReferer("https://notgoogle.com/search", "cheatsheet.hermann.digital").medium, "referral");
  assert.equal(parseReferer("https://www.google.de/search?q=snowplow", "cheatsheet.hermann.digital").medium, "search");
  assert.equal(parseReferer("https://duckduckgo.com/?q=snowplow", "cheatsheet.hermann.digital").medium, "search");
  assert.equal(parseReferer("https://x.com/snowplow", "cheatsheet.hermann.digital").medium, "social");
  assert.equal(parseReferer("https://github.com/davidher-mann/cheatsheet", "cheatsheet.hermann.digital").medium, "social");
  assert.equal(parseReferer("https://cheatsheet.hermann.digital/", "cheatsheet.hermann.digital").medium, "internal");
  assert.equal(parseReferer(undefined, "cheatsheet.hermann.digital").medium, "direct");
});

test("Envelope arrays, empty cx.data, UUID validation, and SP-Anonymous session hashing", async () => {
  const ctx = makeEdgeCtx();

  // Array passed as ue_px envelope -> schema_violations
  const arrayUe = await processTP2Event(
    { e: "ue", aid: "snowplow-cheatsheet", ue_px: b64url([{ schema: "x" }]) },
    ctx
  );
  assert.equal(arrayUe.ok, false);
  assert.ok(!arrayUe.ok && !arrayUe.rejected && arrayUe.bad.failure_type === "schema_violations");

  // Empty cx.data: [] -> schema_violations
  const emptyCx = await processTP2Event(
    {
      e: "pv",
      aid: "snowplow-cheatsheet",
      cx: b64url({
        schema: "iglu:com.snowplowanalytics.snowplow/contexts/jsonschema/1-0-0",
        data: [],
      }),
    },
    ctx
  );
  assert.equal(emptyCx.ok, false);
  assert.ok(!emptyCx.ok && !emptyCx.rejected && emptyCx.bad.failure_type === "schema_violations");

  // Non-UUID eid replaced with generated UUID
  const nonUuid = await processTP2Event(
    { e: "pv", aid: "snowplow-cheatsheet", eid: "not-a-valid-uuid" },
    ctx
  );
  assert.equal(nonUuid.ok, true);
  if (nonUuid.ok) {
    assert.notEqual(nonUuid.row.event_id, "not-a-valid-uuid");
    assert.match(nonUuid.row.event_id, /^[0-9a-f-]{36}$/i);
  }

  // Session hash incorporates salt and matches derived date
  const h1 = await computeEphemeralSessionHash("2026-12-13", "sp-anonymous", "Chrome/131", "salt-a");
  const h2 = await computeEphemeralSessionHash("2026-12-13", "sp-anonymous", "Chrome/131", "salt-b");
  assert.notEqual(h1, h2);
});

test("CORS preflight (SP-Anonymous, origin allowlist), X-Snowplow-Debug isolation, 413, 404/405, and /api/health", async () => {
  const { db, raw } = createSqliteD1();
  const env = createTestEnv(db, { ALLOWED_ORIGINS: "https://preview.hermann.digital" });

  // Same-origin OPTIONS includes SP-Anonymous and credentials
  const sameOriginPreflight = await worker.fetch(
    new Request("https://cheatsheet.hermann.digital/t/v2", {
      method: "OPTIONS",
      headers: { Origin: "https://cheatsheet.hermann.digital" },
    }),
    env,
    dummyCtx
  );
  assert.equal(sameOriginPreflight.status, 204);
  assert.equal(
    sameOriginPreflight.headers.get("Access-Control-Allow-Origin"),
    "https://cheatsheet.hermann.digital"
  );
  assert.equal(sameOriginPreflight.headers.get("Access-Control-Allow-Credentials"), "true");
  assert.ok(
    sameOriginPreflight.headers.get("Access-Control-Allow-Headers")?.includes("SP-Anonymous")
  );

  // Third-party Origin must NOT be reflected
  const evilPreflight = await worker.fetch(
    new Request("https://cheatsheet.hermann.digital/t/v2", {
      method: "OPTIONS",
      headers: { Origin: "https://evil.example" },
    }),
    env,
    dummyCtx
  );
  assert.equal(evilPreflight.status, 204);
  assert.equal(evilPreflight.headers.get("Access-Control-Allow-Origin"), null);
  assert.equal(evilPreflight.headers.get("Access-Control-Allow-Credentials"), null);
  assert.equal(evilPreflight.headers.get("Vary"), "Origin");

  // Explicitly allowlisted origin gets ACAO without X-Snowplow-Debug
  const allowlistedPreflight = await worker.fetch(
    new Request("https://cheatsheet.hermann.digital/t/v2", {
      method: "OPTIONS",
      headers: { Origin: "https://preview.hermann.digital" },
    }),
    env,
    dummyCtx
  );
  assert.equal(
    allowlistedPreflight.headers.get("Access-Control-Allow-Origin"),
    "https://preview.hermann.digital"
  );
  assert.equal(
    allowlistedPreflight.headers.get("Access-Control-Allow-Headers")?.includes("X-Snowplow-Debug"),
    false
  );

  // Cross-origin POST must NOT expose X-Snowplow-Debug payload details
  const crossOriginPost = await worker.fetch(
    new Request("https://cheatsheet.hermann.digital/t/v2", {
      method: "POST",
      headers: {
        Origin: "https://preview.hermann.digital",
        "Content-Type": "application/json",
        "X-Snowplow-Debug": "1",
      },
      body: JSON.stringify({
        schema: "iglu:com.snowplowanalytics.snowplow/payload_data/jsonschema/1-0-4",
        data: [{ e: "pv", aid: "snowplow-cheatsheet", eid: "10000000-0000-4000-8000-000000000011" }],
      }),
    }),
    env,
    dummyCtx
  );
  assert.equal(crossOriginPost.status, 200);
  const crossJson = (await crossOriginPost.json()) as Record<string, unknown>;
  assert.equal(crossJson.accepted, 1);
  assert.equal("eventIds" in crossJson, false);
  assert.equal("errors" in crossJson, false);

  // Oversized body -> 413
  const hugeRes = await worker.fetch(
    new Request("https://cheatsheet.hermann.digital/t/v2", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "x".repeat(MAX_PAYLOAD_BYTES + 100),
    }),
    env,
    dummyCtx
  );
  assert.equal(hugeRes.status, 413);

  // Strict 404/405 on unknown /api/*, /t/*, and invalid methods
  const unknownApi = await worker.fetch(
    new Request("https://cheatsheet.hermann.digital/api/nonexistent"),
    env,
    dummyCtx
  );
  assert.equal(unknownApi.status, 404);
  assert.ok(unknownApi.headers.get("Content-Type")?.includes("application/json"));

  const unknownCollector = await worker.fetch(
    new Request("https://cheatsheet.hermann.digital/t/v99"),
    env,
    dummyCtx
  );
  assert.equal(unknownCollector.status, 404);

  const wrongMethodPost = await worker.fetch(
    new Request("https://cheatsheet.hermann.digital/t/v2", { method: "GET" }),
    env,
    dummyCtx
  );
  assert.equal(wrongMethodPost.status, 405);
  assert.equal(wrongMethodPost.headers.get("Allow"), "POST, OPTIONS");

  const wrongMethodPixel = await worker.fetch(
    new Request("https://cheatsheet.hermann.digital/i", { method: "POST" }),
    env,
    dummyCtx
  );
  assert.equal(wrongMethodPixel.status, 405);

  const wrongMethodOverview = await worker.fetch(
    new Request("https://cheatsheet.hermann.digital/api/usage/overview", { method: "DELETE" }),
    env,
    dummyCtx
  );
  assert.equal(wrongMethodOverview.status, 405);

  // /api/health runs SELECT 1 against D1
  const healthOk = await worker.fetch(
    new Request("https://cheatsheet.hermann.digital/api/health"),
    env,
    dummyCtx
  );
  assert.equal(healthOk.status, 200);
  const healthJson = (await healthOk.json()) as { status: string; database: string };
  assert.equal(healthJson.status, "ok");
  assert.equal(healthJson.database, "ok");

  // Broken DB causes 503 on /api/health and 500 with CORS headers on collector route
  const brokenDb = {
    prepare() {
      throw new Error("D1 offline");
    },
    async batch() {
      throw new Error("D1 offline");
    },
  } as unknown as D1Database;
  const brokenEnv = createTestEnv(brokenDb);

  const healthDegraded = await worker.fetch(
    new Request("https://cheatsheet.hermann.digital/api/health"),
    brokenEnv,
    dummyCtx
  );
  assert.equal(healthDegraded.status, 503);

  const errorCollector = await worker.fetch(
    new Request("https://cheatsheet.hermann.digital/t/v2", {
      method: "POST",
      headers: {
        Origin: "https://cheatsheet.hermann.digital",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        schema: "iglu:com.snowplowanalytics.snowplow/payload_data/jsonschema/1-0-4",
        data: [{ e: "pv", aid: "snowplow-cheatsheet" }],
      }),
    }),
    brokenEnv,
    dummyCtx
  );
  assert.equal(errorCollector.status, 500);
  assert.equal(
    errorCollector.headers.get("Access-Control-Allow-Origin"),
    "https://cheatsheet.hermann.digital"
  );

  raw.close();
});

test("End-to-end Worker ingest (bulk_action, SP-Anonymous, foreign aid, GET /i), daily_rollups, context counts, and 90-day retention", async () => {
  const { db, raw } = createSqliteD1();
  const env = createTestEnv(db, { SESSION_HASH_SALT: "test-salt" });
  const nowMs = Date.now();
  const now = String(nowMs);

  // Foreign aid rejected with 403 and zero D1 writes
  const foreignRes = await worker.fetch(
    new Request("https://cheatsheet.hermann.digital/t/v2", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        schema: "iglu:com.snowplowanalytics.snowplow/payload_data/jsonschema/1-0-4",
        data: [{ e: "pv", aid: "evil-app-id" }],
      }),
    }),
    env,
    dummyCtx
  );
  assert.equal(foreignRes.status, 403);
  assert.equal((raw.prepare("SELECT COUNT(*) AS cnt FROM atomic_events").get() as { cnt: number }).cnt, 0);
  assert.equal((raw.prepare("SELECT COUNT(*) AS cnt FROM bad_events").get() as { cnt: number }).cnt, 0);

  const contextEnvelope = {
    schema: "iglu:com.snowplowanalytics.snowplow/contexts/jsonschema/1-0-0",
    data: [
      {
        schema: "iglu:digital.hermann/cheatsheet_context/jsonschema/1-0-0",
        data: {
          cheatsheet_version: "1.0.0",
          theme: "dark",
          view: "cheatsheet",
          active_filter_length: 4,
          visible_parameter_count: 2,
        },
      },
    ],
  };

  const batch = {
    schema: "iglu:com.snowplowanalytics.snowplow/payload_data/jsonschema/1-0-4",
    data: [
      {
        e: "pv",
        eid: "10000000-0000-4000-8000-000000000001",
        dtm: now,
        stm: now,
        aid: "snowplow-cheatsheet",
        p: "web",
        tv: "js-4.10.3",
        url: "https://cheatsheet.hermann.digital/",
        refr: "https://github.com/davidher-mann/cheatsheet",
        cx: b64url(contextEnvelope),
      },
      {
        e: "pp",
        eid: "10000000-0000-4000-8000-000000000002",
        dtm: now,
        stm: now,
        aid: "snowplow-cheatsheet",
        p: "web",
        url: "https://cheatsheet.hermann.digital/",
        pp_miy: "0",
        pp_may: "840",
        cx: b64url(contextEnvelope),
      },
      {
        e: "ue",
        eid: "10000000-0000-4000-8000-000000000003",
        dtm: now,
        stm: now,
        aid: "snowplow-cheatsheet",
        p: "web",
        url: "https://cheatsheet.hermann.digital/",
        ue_px: b64url({
          schema: "iglu:com.snowplowanalytics.snowplow/unstruct_event/jsonschema/1-0-0",
          data: {
            schema: "iglu:digital.hermann/cheatsheet_search/jsonschema/1-0-0",
            data: {
              search_term: "unknown_param",
              query_length: 13,
              result_count: 0,
              matching_categories: 0,
              is_zero_result: true,
            },
          },
        }),
        cx: b64url(contextEnvelope),
      },
      {
        e: "ue",
        eid: "10000000-0000-4000-8000-000000000004",
        dtm: now,
        stm: now,
        aid: "snowplow-cheatsheet",
        p: "web",
        url: "https://cheatsheet.hermann.digital/",
        ue_px: b64url({
          schema: "iglu:com.snowplowanalytics.snowplow/unstruct_event/jsonschema/1-0-0",
          data: {
            schema: "iglu:digital.hermann/parameter_interaction/jsonschema/1-0-0",
            data: {
              action: "copy_value",
              category_title: "Self-describing events",
              parameter_name: "ue_px",
              subcategory_title: "Event properties (Base64 encoded)",
              copied_field: "column_name",
            },
          },
        }),
        cx: b64url(contextEnvelope),
      },
      {
        e: "ue",
        eid: "10000000-0000-4000-8000-000000000007",
        dtm: now,
        stm: now,
        aid: "snowplow-cheatsheet",
        p: "web",
        url: "https://cheatsheet.hermann.digital/",
        ue_px: b64url({
          schema: "iglu:com.snowplowanalytics.snowplow/unstruct_event/jsonschema/1-0-0",
          data: {
            schema: "iglu:digital.hermann/bulk_action/jsonschema/1-0-0",
            data: { action: "expand_all" },
          },
        }),
        cx: b64url(contextEnvelope),
      },
      // Redacted search should not inflate totalSearches / zeroResultSearches KPIs
      {
        e: "ue",
        eid: "10000000-0000-4000-8000-000000000008",
        dtm: now,
        stm: now,
        aid: "snowplow-cheatsheet",
        p: "web",
        url: "https://cheatsheet.hermann.digital/",
        ue_px: b64url({
          schema: "iglu:com.snowplowanalytics.snowplow/unstruct_event/jsonschema/1-0-0",
          data: {
            schema: "iglu:digital.hermann/cheatsheet_search/jsonschema/1-0-0",
            data: {
              search_term: "[redacted]",
              query_length: 18,
              result_count: 0,
              matching_categories: 0,
              is_zero_result: true,
            },
          },
        }),
        cx: b64url(contextEnvelope),
      },
      // Deliberate bad event -> should be quarantined to bad_events
      {
        e: "ue",
        eid: "10000000-0000-4000-8000-000000000005",
        dtm: now,
        stm: now,
        aid: "snowplow-cheatsheet",
        p: "web",
        ue_px: b64url({
          schema: "iglu:com.snowplowanalytics.snowplow/unstruct_event/jsonschema/1-0-0",
          data: {
            schema: "iglu:digital.hermann/parameter_interaction/jsonschema/1-0-0",
            data: {
              action: "bogus_action",
              category_title: "Self-describing events",
            },
          },
        }),
      },
    ],
  };

  // Send with SP-Anonymous: * and a CF-Connecting-IP — IP must not affect ephemeral_session_hash
  const postRes = await worker.fetch(
    new Request("https://cheatsheet.hermann.digital/t/v2", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/131.0.0.0 Safari/537.36",
        "SP-Anonymous": "*",
        "CF-Connecting-IP": "198.51.100.1",
        "X-Snowplow-Debug": "1",
      },
      body: JSON.stringify(batch),
    }),
    env,
    dummyCtx
  );
  assert.equal(postRes.status, 200);
  const postJson = (await postRes.json()) as { accepted: number; quarantined: number };
  assert.equal(postJson.accepted, 6);
  assert.equal(postJson.quarantined, 1);

  // Send second SP-Anonymous request from a different IP -> same session hash (proving IP ignored)
  await worker.fetch(
    new Request("https://cheatsheet.hermann.digital/t/v2", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/131.0.0.0 Safari/537.36",
        "SP-Anonymous": "*",
        "CF-Connecting-IP": "203.0.113.99",
      },
      body: JSON.stringify({
        schema: "iglu:com.snowplowanalytics.snowplow/payload_data/jsonschema/1-0-4",
        data: [
          {
            e: "pv",
            eid: "10000000-0000-4000-8000-000000000009",
            dtm: now,
            stm: now,
            aid: "snowplow-cheatsheet",
            p: "web",
            url: "https://cheatsheet.hermann.digital/usage",
          },
        ],
      }),
    }),
    env,
    dummyCtx
  );

  const hashes = raw
    .prepare(
      "SELECT DISTINCT ephemeral_session_hash FROM atomic_events WHERE event_id IN ('10000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000009')"
    )
    .all() as Array<{ ephemeral_session_hash: string }>;
  assert.equal(hashes.length, 1, "SP-Anonymous requests from different IPs must ignore client IP");

  // GET /i edge cases: empty query returns GIF without writing, foreign aid returns 403, valid writes
  const emptyPixel = await worker.fetch(
    new Request("https://cheatsheet.hermann.digital/i"),
    env,
    dummyCtx
  );
  assert.equal(emptyPixel.status, 200);
  assert.equal(emptyPixel.headers.get("Content-Type"), "image/gif");

  const foreignPixel = await worker.fetch(
    new Request("https://cheatsheet.hermann.digital/i?e=pv&aid=other-app"),
    env,
    dummyCtx
  );
  assert.equal(foreignPixel.status, 403);

  const pixelRes = await worker.fetch(
    new Request("https://cheatsheet.hermann.digital/i?e=pv&eid=10000000-0000-4000-8000-000000000006&aid=snowplow-cheatsheet&p=web&url=https%3A%2F%2Fcheatsheet.hermann.digital%2Fusage"),
    env,
    dummyCtx
  );
  assert.equal(pixelRes.status, 200);
  assert.equal(pixelRes.headers.get("Content-Type"), "image/gif");

  // Seed a historical rolled-up day (3 days ago) directly into daily_rollups to prove analytics queries it!
  const threeDaysAgo = new Date(nowMs - 3 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  raw
    .prepare(
      `INSERT INTO daily_rollups (
        event_date, good_events, bad_events, page_views, page_pings,
        unstruct_events, unique_sessions, searches, zero_result_searches, updated_at
      ) VALUES (?, 10, 2, 4, 3, 3, 2, 2, 1, ?)`
    )
    .run(threeDaysAgo, new Date(nowMs).toISOString());

  // Query /api/usage/overview with non-standard days=14 -> normalized to 30
  const overviewRes = await worker.fetch(
    new Request("https://cheatsheet.hermann.digital/api/usage/overview?days=14&fresh=1"),
    env,
    dummyCtx
  );
  assert.equal(overviewRes.status, 200);
  const overview = (await overviewRes.json()) as UsageOverviewResponse;

  assert.equal(overview.windowDays, 30);
  // Today live: 8 good (6 from batch + 1 SP-Anon pv + 1 pixel pv) + 10 from daily_rollups = 18
  assert.equal(overview.pipeline.goodEvents, 18);
  // Today live: 1 bad + 2 from daily_rollups = 3
  assert.equal(overview.pipeline.badEvents, 3);
  assert.equal(overview.pipeline.pageViews, 7); // 3 live + 4 rolled up
  assert.equal(overview.pipeline.pagePings, 4); // 1 live + 3 rolled up
  assert.equal(overview.pipeline.unstructEvents, 7); // 4 live + 3 rolled up
  // Searches exclude [redacted]: 1 live + 2 rolled up = 3; zeroResult: 1 live + 1 rolled up = 2
  assert.equal(overview.pipeline.totalSearches, 3);
  assert.equal(overview.pipeline.zeroResultSearches, 2);
  assert.equal(overview.zeroResultSearches[0].term, "unknown_param");
  assert.equal(overview.topParameters[0].parameter, "ue_px");
  assert.equal(overview.topParameters[0].copies, 1);

  // Verify cheatsheet_context/1-0-0 attached entity count is reported in schemaMetrics!
  const ctxMetric = overview.schemaMetrics.find(
    (m) => m.schemaUri === "iglu:digital.hermann/cheatsheet_context/jsonschema/1-0-0"
  );
  assert.ok(ctxMetric, "cheatsheet_context/1-0-0 must be present in schemaMetrics");
  assert.equal(ctxMetric.goodCount, 6);

  // Verify bulk_action/1-0-0 count
  const bulkMetric = overview.schemaMetrics.find(
    (m) => m.schemaUri === "iglu:digital.hermann/bulk_action/jsonschema/1-0-0"
  );
  assert.equal(bulkMetric?.goodCount, 1);

  // Seed rows older than 90 days and verify hourly rollup & retention prunes them
  const oldDate = new Date(nowMs - 100 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  raw
    .prepare(
      `INSERT INTO atomic_events (
        event_id, collector_tstamp, derived_tstamp, event_date, app_id, platform,
        v_collector, v_etl, event
      ) VALUES ('old-atomic-1', ?, ?, ?, 'snowplow-cheatsheet', 'web', 'c', 'e', 'pv')`
    )
    .run(`${oldDate}T00:00:00.000Z`, `${oldDate}T00:00:00.000Z`, oldDate);
  raw
    .prepare(
      `INSERT INTO bad_events (
        id, collector_tstamp, event_date, failure_type, schema_key,
        error_summary, errors_json, raw_payload_snippet
      ) VALUES ('old-bad-1', ?, ?, 'adapter_failures', NULL, 'old', '[]', '{}')`
    )
    .run(`${oldDate}T00:00:00.000Z`, oldDate);

  const rollupResult = await runHourlyRollupAndRetention(db, nowMs);
  assert.equal(rollupResult.prunedAtomic, 1);
  assert.equal(rollupResult.prunedBad, 1);

  const oldAtomicRemaining = raw
    .prepare("SELECT COUNT(*) AS cnt FROM atomic_events WHERE event_id = 'old-atomic-1'")
    .get() as { cnt: number };
  assert.equal(oldAtomicRemaining.cnt, 0);

  const todayDate = new Date(nowMs).toISOString().slice(0, 10);
  const todayRollup = raw
    .prepare("SELECT * FROM daily_rollups WHERE event_date = ?")
    .get(todayDate) as Record<string, unknown>;
  assert.ok(todayRollup, "daily_rollups should have today's aggregated row");
  assert.equal(todayRollup.good_events, 8);
  assert.equal(todayRollup.bad_events, 1);
  assert.equal(todayRollup.searches, 1);
  assert.equal(todayRollup.zero_result_searches, 1);

  raw.close();
});

test("processTP2Event rejects unknown event types into adapter_failures and foreign aid as rejected", async () => {
  const unknownType = await processTP2Event(
    { e: "invalid_type", aid: "snowplow-cheatsheet" },
    makeEdgeCtx({ userAgent: "curl/8.0" })
  );
  assert.equal(unknownType.ok, false);
  if (!unknownType.ok && !unknownType.rejected) {
    assert.equal(unknownType.bad.failure_type, "adapter_failures");
  } else {
    assert.fail("Expected adapter_failures bad row");
  }

  const foreignAid = await processTP2Event(
    { e: "pv", aid: "other-app" },
    makeEdgeCtx()
  );
  assert.equal(foreignAid.ok, false);
  assert.equal(!foreignAid.ok && foreignAid.rejected, true);
});

// ---------------------------------------------------------------------------------------------
// Review fixes: validation bypass, what reaches the public dashboard, abuse limits, visits, caching
// ---------------------------------------------------------------------------------------------

const PAYLOAD_DATA = "iglu:com.snowplowanalytics.snowplow/payload_data/jsonschema/1-0-4";
const UNSTRUCT = "iglu:com.snowplowanalytics.snowplow/unstruct_event/jsonschema/1-0-0";
const CONTEXTS = "iglu:com.snowplowanalytics.snowplow/contexts/jsonschema/1-0-0";
const SITE = "https://cheatsheet.hermann.digital";

function ueEvent(schema: string, data: Record<string, unknown>, extra: Record<string, string> = {}) {
  return {
    e: "ue",
    aid: "snowplow-cheatsheet",
    p: "web",
    url: `${SITE}/`,
    ue_px: b64url({ schema: UNSTRUCT, data: { schema, data } }),
    ...extra,
  };
}

function postBatch(env: Env, events: unknown[], headers: Record<string, string> = {}) {
  return worker.fetch(
    new Request(`${SITE}/t/v2`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify({ schema: PAYLOAD_DATA, data: events }),
    }),
    env,
    dummyCtx
  );
}

const count = (raw: DatabaseSync, table: string) =>
  (raw.prepare(`SELECT COUNT(*) AS cnt FROM ${table}`).get() as { cnt: number }).cnt;

test("additionalProperties: false cannot be bypassed with Object.prototype property names", () => {
  const uri = "iglu:digital.hermann/bulk_action/jsonschema/1-0-0";
  const check = (data: unknown) => validateSelfDescribingJson({ schema: uri, data }, "event");

  assert.equal(check({ action: "expand_all" }).valid, true);
  for (const name of ["toString", "constructor", "valueOf", "hasOwnProperty"]) {
    const result = check({ action: "expand_all", [name]: "smuggled" });
    assert.equal(result.valid, false, `${name} must count as an additional property`);
    assert.ok(result.errors[0].includes("additional property"));
  }
  assert.equal(check(JSON.parse('{"action":"expand_all","__proto__":"smuggled"}')).valid, false);

  // A required property cannot be satisfied by an inherited one.
  assert.equal(check(Object.create({ action: "expand_all" })).valid, false);

  // Nothing may sit next to `schema` and `data`: it would be stored unchecked.
  const withSibling = validateSelfDescribingJson(
    { schema: uri, data: { action: "expand_all" }, note: "stored unchecked" },
    "event"
  );
  assert.equal(withSibling.valid, false);

  // Free text in a property name or a schema URI is not repeated in the error.
  const oddKey = check({ action: "expand_all", "FREE TEXT in a key": 1 });
  assert.ok(!oddKey.errors.join(" ").includes("FREE TEXT"));
  const oddUri = validateSelfDescribingJson({ schema: "iglu:FREE TEXT", data: {} }, "event");
  assert.ok(!oddUri.errors.join(" ").includes("FREE TEXT"));
  assert.equal(parseIgluUri(`iglu:digital.hermann/${"a".repeat(300)}/jsonschema/1-0-0`), null);
});

test("a cx that decodes to null is a schema violation, and oversized entities are not stored", async () => {
  const nullCx = await processTP2Event(
    { e: "pv", aid: "snowplow-cheatsheet", cx: Buffer.from("null").toString("base64") },
    makeEdgeCtx()
  );
  assert.equal(nullCx.ok, false);
  if (!nullCx.ok && !nullCx.rejected) assert.equal(nullCx.bad.failure_type, "schema_violations");

  // browser_context allows additional properties, so it could carry a large blob.
  const bigCx = await processTP2Event(
    {
      e: "pv",
      aid: "snowplow-cheatsheet",
      cx: b64url({
        schema: CONTEXTS,
        data: [
          {
            schema: "iglu:com.snowplowanalytics.snowplow/browser_context/jsonschema/2-0-0",
            data: {
              viewport: "1x1",
              documentSize: "1x1",
              resolution: "1x1",
              colorDepth: 24,
              devicePixelRatio: 1,
              cookiesEnabled: false,
              online: true,
              blob: "x".repeat(MAX_STORED_JSON_CHARS),
            },
          },
        ],
      }),
    },
    makeEdgeCtx()
  );
  assert.equal(bigCx.ok, false, "entities over the stored size limit must not be accepted");
});

test("search terms and paths are sanitized again by the collector", async () => {
  assert.equal(sanitizeStoredSearchTerm("  UE_PX  "), "ue_px");
  assert.equal(sanitizeStoredSearchTerm("column:page_url"), "column:page_url");
  assert.equal(sanitizeStoredSearchTerm("e=pv"), "e=pv");
  assert.equal(sanitizeStoredSearchTerm("jane.doe@mail.example"), "[redacted]");
  assert.equal(sanitizeStoredSearchTerm("see https://x.example/y"), "[redacted]");
  assert.equal(sanitizeStoredSearchTerm("1797176763590"), "[redacted]");
  assert.equal(sanitizeStoredSearchTerm("<b>hello</b>"), "[redacted]");
  assert.equal(sanitizeStoredSearchTerm("grüße 🙂"), "[redacted]");
  assert.equal(sanitizeStoredSearchTerm("[redacted]"), "[redacted]");

  assert.equal(extractUrlPath(`${SITE}/usage?q=secret#frag`), "/usage");
  assert.equal(extractUrlPath(`${SITE}/`), "/");
  assert.equal(extractUrlPath(`${SITE}/some free text here`), "/(other)");
  assert.equal(extractUrlPath(`${SITE}/decode`), "/decode");
  assert.equal(extractUrlPath(`${SITE}/usage/`), "/usage");
  assert.equal(extractUrlPath(`${SITE}/visit-evil.example`), "/(other)");
  assert.equal(extractUrlPath(`${SITE}/${"a".repeat(200)}`), "/(other)");

  // An unsanitized term posted straight to the collector is redacted in the column and in the stored JSON.
  const outcome = await processTP2Event(
    ueEvent("iglu:digital.hermann/cheatsheet_search/jsonschema/1-0-0", {
      search_term: "Jane.Doe@mail.example",
      query_length: 21,
      result_count: 0,
      matching_categories: 0,
      is_zero_result: true,
    }),
    makeEdgeCtx()
  );
  assert.equal(outcome.ok, true);
  if (outcome.ok) {
    assert.equal(outcome.row.search_term, "[redacted]");
    assert.ok(!outcome.row.unstruct_event_json?.toLowerCase().includes("jane"));
  }
});

test("parameter interactions must name something that is on the cheat sheet", async () => {
  const interaction = (data: Record<string, unknown>) =>
    processTP2Event(
      ueEvent("iglu:digital.hermann/parameter_interaction/jsonschema/1-0-0", {
        action: "copy_value",
        category_title: "Self-describing events",
        parameter_name: "ue_px",
        subcategory_title: "Event properties (Base64 encoded)",
        ...data,
      }),
      makeEdgeCtx()
    );

  assert.equal((await interaction({ copied_field: "column_name" })).ok, true);
  assert.equal((await interaction({})).ok, true);
  for (const foreign of [
    { parameter_name: "FREE TEXT" },
    { category_title: "FREE TEXT" },
    { copied_field: "FREE TEXT" },
  ]) {
    const outcome = await interaction(foreign);
    assert.equal(outcome.ok, false);
    if (!outcome.ok && !outcome.rejected) {
      assert.equal(outcome.bad.failure_type, "enrichment_failures");
      assert.ok(!outcome.bad.error_summary.includes("FREE TEXT"));
    }
  }
});

test("bad events never keep or publish query strings, and the public API has no raw payload", async () => {
  const { db, raw } = createSqliteD1();
  const env = createTestEnv(db);

  // A schema violation from the page itself: the page URL carries the visitor's search.
  const res = await postBatch(env, [
    {
      e: "ue",
      aid: "snowplow-cheatsheet",
      url: `${SITE}/?q=jane.doe@mail.example`,
      refr: "https://intranet.example/doc?token=abc#section",
    },
  ]);
  assert.equal(res.status, 200);
  const stored = raw.prepare("SELECT raw_payload_snippet, schema_key FROM bad_events").get() as {
    raw_payload_snippet: string;
    schema_key: string | null;
  };
  assert.ok(stored.raw_payload_snippet.includes(`${SITE}/`));
  assert.ok(!stored.raw_payload_snippet.includes("jane.doe"));
  assert.ok(!stored.raw_payload_snippet.includes("token=abc"));

  // An adapter failure keeps a snippet of the raw body: query strings are cut there too, and a
  // schema key that is not a schema URI is dropped.
  const adapter = await worker.fetch(
    new Request(`${SITE}/t/v2`, {
      method: "POST",
      body: JSON.stringify({
        schema: "FREE TEXT instead of a schema",
        data: [{ e: "pv", aid: "snowplow-cheatsheet", url: `${SITE}/?q=secret-search` }],
      }),
    }),
    env,
    dummyCtx
  );
  assert.equal(adapter.status, 200);
  const rows = raw.prepare("SELECT raw_payload_snippet, schema_key, error_summary FROM bad_events").all() as Array<{
    raw_payload_snippet: string;
    schema_key: string | null;
    error_summary: string;
  }>;
  assert.equal(rows.length, 2);
  for (const row of rows) {
    assert.ok(!row.raw_payload_snippet.includes("secret-search"));
    assert.equal(row.schema_key, null);
    assert.ok(!row.error_summary.includes("FREE TEXT"));
  }

  const overview = await worker.fetch(new Request(`${SITE}/api/usage/overview?days=7`), env, dummyCtx);
  const body = (await overview.json()) as UsageOverviewResponse;
  assert.equal(body.recentBad.length, 2);
  for (const bad of body.recentBad) {
    assert.ok(!("raw_payload_snippet" in bad), "the raw payload is not part of the public API");
  }
  assert.ok(!JSON.stringify(body).includes("FREE TEXT"));
});

test("bodies that are not this site's events are refused without a database write", async () => {
  const { db, raw } = createSqliteD1();
  const env = createTestEnv(db);
  const post = (body: string) =>
    worker.fetch(new Request(`${SITE}/t/v2`, { method: "POST", body }), env, dummyCtx);

  for (const body of [
    "not json at all",
    "",
    "[]",
    JSON.stringify({ schema: "x".repeat(5000), data: [{ e: "pv" }] }),
    JSON.stringify({ schema: PAYLOAD_DATA, data: [] }),
    JSON.stringify({ schema: PAYLOAD_DATA, data: Array.from({ length: 26 }, () => ({ e: "pv", aid: "other-app" })) }),
  ]) {
    const res = await post(body);
    assert.equal(res.status, 400, `expected 400 for ${body.slice(0, 30)}`);
  }
  assert.equal(count(raw, "bad_events"), 0);
  assert.equal(count(raw, "atomic_events"), 0);

  // This site's own oversized batch is still quarantined, so a tracker bug stays visible.
  const own = await post(
    JSON.stringify({
      schema: PAYLOAD_DATA,
      data: Array.from({ length: 26 }, () => ({ e: "pv", aid: "snowplow-cheatsheet" })),
    })
  );
  assert.equal(own.status, 200);
  assert.equal(count(raw, "bad_events"), 1);
});

test("the collector is rate limited per client and writes nothing when the limit is hit", async () => {
  const { db, raw } = createSqliteD1();
  const seenKeys: string[] = [];
  let allow = true;
  const env = createTestEnv(db, {
    COLLECTOR_RATE_LIMIT: {
      limit: async ({ key }: { key: string }) => {
        seenKeys.push(key);
        return { success: allow };
      },
    } as RateLimit,
  });
  const headers = { "CF-Connecting-IP": "203.0.113.9" };

  assert.equal((await postBatch(env, [{ e: "pv", aid: "snowplow-cheatsheet" }], headers)).status, 200);
  assert.equal(count(raw, "atomic_events"), 1);

  allow = false;
  const limited = await postBatch(env, [{ e: "pv", aid: "snowplow-cheatsheet" }], headers);
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("Retry-After"), "60");
  const pixel = await worker.fetch(
    new Request(`${SITE}/i?e=pv&aid=snowplow-cheatsheet`, { headers }),
    env,
    dummyCtx
  );
  assert.equal(pixel.status, 429);
  assert.equal(count(raw, "atomic_events"), 1);
  assert.equal(count(raw, "bad_events"), 0);
  assert.deepEqual(seenKeys, ["203.0.113.9", "203.0.113.9", "203.0.113.9"]);

  // The IP is the limiter's key only: it is in no stored column.
  const dump = JSON.stringify(raw.prepare("SELECT * FROM atomic_events").all());
  assert.ok(!dump.includes("203.0.113.9"));

  // The dashboard's read API is not throttled by the collector limit.
  const overview = await worker.fetch(new Request(`${SITE}/api/usage/overview`, { headers }), env, dummyCtx);
  assert.equal(overview.status, 200);
});

test("visits are counted by the tracker's in-memory session id, not by browser type or IP", async () => {
  const { db, raw } = createSqliteD1();
  const env = createTestEnv(db, { SESSION_HASH_SALT: "test-salt" });
  const chrome = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36";
  const send = (sid: string, page: string, ip: string) =>
    postBatch(env, [{ e: "pv", aid: "snowplow-cheatsheet", p: "web", url: `${SITE}/`, page, sid }], {
      "SP-Anonymous": "*",
      "CF-Connecting-IP": ip,
      "User-Agent": chrome,
    });

  // Two visitors with the same browser, and one of them on two networks.
  await send("11111111-1111-4111-8111-111111111111", "visitor A", "203.0.113.1");
  await send("11111111-1111-4111-8111-111111111111", "visitor A again", "198.51.100.2");
  await send("22222222-2222-4222-8222-222222222222", "visitor B", "203.0.113.1");

  const rows = raw
    .prepare("SELECT page_title, ephemeral_session_hash AS hash FROM atomic_events ORDER BY page_title")
    .all() as Array<{ page_title: string; hash: string }>;
  assert.equal(rows.length, 3);
  assert.equal(rows[0].hash, rows[1].hash, "same visit, different network: one session");
  assert.notEqual(rows[0].hash, rows[2].hash, "same browser and network, different visit: two sessions");
  // The id itself is not stored, only its salted hash.
  assert.ok(!JSON.stringify(raw.prepare("SELECT * FROM atomic_events").all()).includes("11111111-1111"));

  const overview = await worker.fetch(new Request(`${SITE}/api/usage/overview?days=7`), env, dummyCtx);
  assert.equal(((await overview.json()) as UsageOverviewResponse).pipeline.uniqueSessions, 2);
});

test("the client IP enters the session hash only together with a salt, and the salt changes the hash", async () => {
  // A sender that is not the page's tracker: no `sid`, no SP-Anonymous header.
  const send = (env: Env, page: string, ip: string) =>
    postBatch(env, [{ e: "pv", aid: "snowplow-cheatsheet", p: "web", url: `${SITE}/`, page }], {
      "CF-Connecting-IP": ip,
      "User-Agent": "curl/8.7.1",
    });
  const stored = (raw: DatabaseSync) =>
    raw
      .prepare("SELECT page_title, event_date, ephemeral_session_hash AS hash FROM atomic_events ORDER BY page_title")
      .all() as Array<{ page_title: string; event_date: string; hash: string }>;

  // (a) Without a salt (the secret is absent, or empty) the IP is left out: two IPs, one hash.
  for (const missingSalt of [undefined, ""]) {
    const { db, raw } = createSqliteD1();
    const env = createTestEnv(db, { SESSION_HASH_SALT: missingSalt });
    assert.equal((await send(env, "1", "203.0.113.1")).status, 200);
    assert.equal((await send(env, "2", "198.51.100.2")).status, 200);
    const rows = stored(raw);
    assert.equal(rows.length, 2, "no event is lost without a salt");
    assert.equal(rows[0].hash, rows[1].hash, "without a salt, the IP must not influence the hash");
  }

  // (b) With a salt, the IP tells two senders without a `sid` apart.
  {
    const { db, raw } = createSqliteD1();
    const env = createTestEnv(db, { SESSION_HASH_SALT: "salt-a" });
    await send(env, "1", "203.0.113.1");
    await send(env, "2", "198.51.100.2");
    await send(env, "3", "203.0.113.1");
    const rows = stored(raw);
    assert.equal(rows.length, 3);
    assert.notEqual(rows[0].hash, rows[1].hash, "with a salt, different IPs are different sessions");
    assert.equal(rows[0].hash, rows[2].hash, "with a salt, the same IP is the same session");
  }

  // (c) The same request (IP, user agent, date) under two salts: the salt is part of the hash.
  {
    const { db, raw } = createSqliteD1();
    await send(createTestEnv(db, { SESSION_HASH_SALT: "salt-a" }), "1", "203.0.113.1");
    await send(createTestEnv(db, { SESSION_HASH_SALT: "salt-b" }), "2", "203.0.113.1");
    const rows = stored(raw);
    assert.equal(rows.length, 2);
    assert.equal(rows[0].event_date, rows[1].event_date);
    assert.notEqual(rows[0].hash, rows[1].hash, "a different salt must give a different hash");
  }
});

test("a fresh overview is never cached by the browser; the default one still is", async () => {
  const { db } = createSqliteD1();
  const env = createTestEnv(db);
  const get = (query: string, headers: Record<string, string> = {}) =>
    worker.fetch(new Request(`${SITE}/api/usage/overview${query}`, { headers }), env, dummyCtx);

  const normal = await get("?days=7");
  assert.equal(normal.headers.get("Cache-Control"), "public, max-age=30, s-maxage=30");

  const fresh = await get("?days=7&fresh=1");
  assert.equal(fresh.headers.get("Cache-Control"), "no-store");
  assert.equal(((await fresh.json()) as UsageOverviewResponse).windowDays, 7);

  // From another site, fresh=1 is ignored and the cacheable answer is returned.
  const crossSite = await get("?days=7&fresh=1", { Origin: "https://evil.example" });
  assert.equal(crossSite.headers.get("Cache-Control"), "public, max-age=30, s-maxage=30");
});

test("a page view of the decode page is accepted with its view in the context", async () => {
  const outcome = await processTP2Event(
    {
      e: "pv",
      aid: "snowplow-cheatsheet",
      url: `${SITE}/decode`,
      cx: b64url({
        schema: CONTEXTS,
        data: [
          {
            schema: "iglu:digital.hermann/cheatsheet_context/jsonschema/1-0-0",
            data: {
              cheatsheet_version: "1.0.0",
              theme: "dark",
              view: "decode",
              active_filter_length: 0,
              visible_parameter_count: 0,
            },
          },
        ],
      }),
    },
    makeEdgeCtx()
  );
  assert.equal(outcome.ok, true);
  if (outcome.ok) assert.equal(outcome.row.page_urlpath, "/decode");
});

test("an oversized batch cannot carry a long schema key or a query string into bad_events", async () => {
  const { db, raw } = createSqliteD1();
  const env = createTestEnv(db);
  const events = Array.from({ length: 26 }, () => ({
    e: "pv",
    aid: "snowplow-cheatsheet",
    url: `${SITE}/?q=secret-search`,
    refr: "https:\\/\\/intranet.example\\/doc?token=abc",
  }));

  // The version part of payload_data may not be used to carry text: the row is kept without it.
  const longVersion = await worker.fetch(
    new Request(`${SITE}/t/v2`, {
      method: "POST",
      body: JSON.stringify({ schema: `${PAYLOAD_DATA.slice(0, -1)}${"9".repeat(5000)}`, data: events }),
    }),
    env,
    dummyCtx
  );
  assert.equal(longVersion.status, 200);
  const first = raw.prepare("SELECT schema_key, raw_payload_snippet FROM bad_events").get() as {
    schema_key: string | null;
    raw_payload_snippet: string;
  };
  assert.equal(first.schema_key, null, "an over-long schema is not kept as schema key");
  assert.ok(first.raw_payload_snippet.length <= 600);

  // A real payload_data schema with too many events: quarantined with the short schema key,
  // and the snippet is built from the parsed values, so no URL encoding hides a query string.
  const body = JSON.stringify({ schema: PAYLOAD_DATA, data: events }).replace(/\//g, "\\/");
  const tooMany = await worker.fetch(new Request(`${SITE}/t/v2`, { method: "POST", body }), env, dummyCtx);
  assert.equal(tooMany.status, 200);
  const rows = raw.prepare("SELECT schema_key, raw_payload_snippet FROM bad_events").all() as Array<{
    schema_key: string | null;
    raw_payload_snippet: string;
  }>;
  assert.equal(rows.length, 2);
  assert.equal(rows[1].schema_key, PAYLOAD_DATA);
  for (const row of rows) {
    assert.ok((row.schema_key ?? "").length <= 200);
    assert.ok(!row.raw_payload_snippet.includes("secret-search"));
    assert.ok(!row.raw_payload_snippet.includes("token=abc"));
  }

  const overview = await worker.fetch(new Request(`${SITE}/api/usage/overview?days=7`), env, dummyCtx);
  assert.ok((await overview.text()).length < 20_000, "the public answer stays small");
});

test("raw snippets lose query strings whatever the URL looks like", () => {
  for (const text of [
    '{"url":"https://host/?q=a b secret"}',
    '{"url":"https:\\/\\/host\\/?q=secret"}',
    '{"url":"/path?q=secret"}',
    '{"url":"https://host/#secret"}',
    '{"url":"https://host/?q=a\\"b secret"}',
  ]) {
    assert.ok(!sanitizeRawSnippet(text).includes("secret"), text);
  }
  assert.equal(sanitizeRawSnippet('{"e":"pv","page":"Title"}'), '{"e":"pv","page":"Title"}');
});

test("a bad event keeps a bounded list of errors, and undeclared properties are counted, not named", async () => {
  const many = Array.from({ length: 3000 }, (_, i) => `error ${i} ${"x".repeat(500)}`);
  const row = makeBadRow(new Date().toISOString(), "2026-12-13", "schema_violations", null, many, {});
  const stored = JSON.parse(row.errors_json) as string[];
  assert.equal(stored.length, 21);
  assert.ok(stored[20].includes("2980 more"));
  assert.ok(stored.every((error) => error.length <= 240));

  // Thousands of undeclared properties are one error, without their names.
  const data: Record<string, unknown> = { action: "expand_all" };
  for (let i = 0; i < 3000; i += 1) data[`visit_evil_example_${i}`] = 0;
  const result = validateSelfDescribingJson(
    { schema: "iglu:digital.hermann/bulk_action/jsonschema/1-0-0", data },
    "event"
  );
  assert.equal(result.valid, false);
  assert.deepEqual(result.errors, ["3000 additional properties not allowed by bulk_action/1-0-0"]);
});

test("the dashboard names only schemas the collector knows and pages the site has", async () => {
  const { db, raw } = createSqliteD1();
  const env = createTestEnv(db);
  const custom = "iglu:buy.cheap-stuff.example/visit_now/jsonschema/1-0-0";

  assert.equal(publishableSchemaKey("iglu:digital.hermann/bulk_action/jsonschema/1-0-0"), "iglu:digital.hermann/bulk_action/jsonschema/1-0-0");
  assert.equal(publishableSchemaKey(PAYLOAD_DATA), PAYLOAD_DATA);
  assert.equal(publishableSchemaKey(custom), UNREGISTERED_SCHEMA_KEY);
  assert.equal(publishableSchemaKey("constructor"), UNREGISTERED_SCHEMA_KEY);
  assert.equal(publishableSchemaKey(null), null);

  // An unregistered schema as event, as entity, and as envelope of the whole batch.
  const res = await postBatch(env, [
    ueEvent(custom, { anything: 1 }),
    { e: "pv", aid: "snowplow-cheatsheet", cx: b64url({ schema: CONTEXTS, data: [{ schema: custom, data: {} }] }) },
    { e: "pv", aid: "snowplow-cheatsheet", url: `${SITE}/visit-evil.example` },
    { e: "pv", aid: "snowplow-cheatsheet", url: `${SITE}/usage/` },
  ]);
  assert.equal(res.status, 200);
  const envelope = await worker.fetch(
    new Request(`${SITE}/t/v2`, {
      method: "POST",
      body: JSON.stringify({ schema: custom, data: [{ e: "pv", aid: "snowplow-cheatsheet" }] }),
    }),
    env,
    dummyCtx
  );
  assert.equal(envelope.status, 200);

  const bad = raw.prepare("SELECT schema_key, error_summary FROM bad_events").all() as Array<{
    schema_key: string | null;
    error_summary: string;
  }>;
  assert.equal(bad.length, 3);
  for (const row of bad) {
    assert.equal(row.schema_key, UNREGISTERED_SCHEMA_KEY);
    assert.ok(!row.error_summary.includes("cheap-stuff"));
  }
  const paths = (raw.prepare("SELECT page_urlpath FROM atomic_events ORDER BY page_urlpath").all() as Array<{
    page_urlpath: string;
  }>).map((row) => row.page_urlpath);
  assert.deepEqual(paths, ["/(other)", "/usage"]);

  const overview = await worker.fetch(new Request(`${SITE}/api/usage/overview?days=7`), env, dummyCtx);
  const text = await overview.text();
  assert.ok(!text.includes("cheap-stuff"));
  assert.ok(!text.includes("evil.example"));
  assert.ok(text.includes(UNREGISTERED_SCHEMA_KEY));
});

test("overview_cache protects D1 when caches.default is unavailable (*.workers.dev) and enforces TTL & 5s fresh cooldown", async () => {
  const { db, raw, stats } = createSqliteD1();
  const env = createTestEnv(db);

  // Seed one event and fetch overview -> cache miss, runs exactly 1 D1 batch round-trip.
  assert.equal((await postBatch(env, [{ e: "pv", aid: "snowplow-cheatsheet", url: `${SITE}/` }])).status, 200);
  stats.batchCalls = 0;

  const firstRes = await worker.fetch(new Request(`${SITE}/api/usage/overview?days=7`), env, dummyCtx);
  assert.equal(firstRes.status, 200);
  assert.equal(firstRes.headers.get("Cache-Control"), "public, max-age=30, s-maxage=30");
  const firstBody = (await firstRes.json()) as UsageOverviewResponse;
  assert.equal(firstBody.pipeline.goodEvents, 1);
  assert.equal(stats.batchCalls, 1, "overview miss should execute all read queries in a single db.batch()");

  // Ingest a second event; repeat requests within 30s (normal) and within 5s (?fresh=1) must hit
  // overview_cache without running another aggregation batch.
  assert.equal((await postBatch(env, [{ e: "pv", aid: "snowplow-cheatsheet", url: `${SITE}/decode` }])).status, 200);
  stats.batchCalls = 0;

  const cachedNormalRes = await worker.fetch(new Request(`${SITE}/api/usage/overview?days=7`), env, dummyCtx);
  assert.equal(cachedNormalRes.status, 200);
  assert.equal(cachedNormalRes.headers.get("Cache-Control"), "public, max-age=30, s-maxage=30");
  assert.equal(((await cachedNormalRes.json()) as UsageOverviewResponse).pipeline.goodEvents, 1);
  assert.equal(stats.batchCalls, 0, "normal request within 30s must hit overview_cache");

  const cooledFreshRes = await worker.fetch(new Request(`${SITE}/api/usage/overview?days=7&fresh=1`), env, dummyCtx);
  assert.equal(cooledFreshRes.status, 200);
  assert.equal(cooledFreshRes.headers.get("Cache-Control"), "no-store");
  assert.equal(((await cooledFreshRes.json()) as UsageOverviewResponse).pipeline.goodEvents, 1);
  assert.equal(stats.batchCalls, 0, "fresh=1 within 5s cooldown must hit overview_cache");

  // Backdate overview_cache by 6s: ?fresh=1 recomputes, normal still uses cache (< 30s).
  raw.prepare("UPDATE overview_cache SET cached_at_ms = cached_at_ms - 6000 WHERE window_days = 7").run();
  const stillCachedNormal = await worker.fetch(new Request(`${SITE}/api/usage/overview?days=7`), env, dummyCtx);
  assert.equal(((await stillCachedNormal.json()) as UsageOverviewResponse).pipeline.goodEvents, 1);
  assert.equal(stats.batchCalls, 0);

  const freshRecomputeRes = await worker.fetch(new Request(`${SITE}/api/usage/overview?days=7&fresh=1`), env, dummyCtx);
  assert.equal(freshRecomputeRes.status, 200);
  assert.equal(freshRecomputeRes.headers.get("Cache-Control"), "no-store");
  assert.equal(((await freshRecomputeRes.json()) as UsageOverviewResponse).pipeline.goodEvents, 2);
  assert.equal(stats.batchCalls, 1, "fresh=1 after 5s cooldown must recompute via a single batch");

  // Ingest a third event and backdate overview_cache by 31s: normal request recomputes after 30s TTL.
  assert.equal((await postBatch(env, [{ e: "pv", aid: "snowplow-cheatsheet", url: `${SITE}/usage` }])).status, 200);
  raw.prepare("UPDATE overview_cache SET cached_at_ms = cached_at_ms - 31000 WHERE window_days = 7").run();
  stats.batchCalls = 0;

  const ttlExpiredRes = await worker.fetch(new Request(`${SITE}/api/usage/overview?days=7`), env, dummyCtx);
  assert.equal(ttlExpiredRes.status, 200);
  assert.equal(ttlExpiredRes.headers.get("Cache-Control"), "public, max-age=30, s-maxage=30");
  assert.equal(((await ttlExpiredRes.json()) as UsageOverviewResponse).pipeline.goodEvents, 3);
  assert.equal(stats.batchCalls, 1, "normal request after 30s TTL must recompute");

  raw.close();
});

test("SQLite query plans use descending indexes for recent feeds (no temp sort) and covering index for breakdowns", () => {
  const { raw } = createSqliteD1();
  const explain = (sql: string, ...params: string[]) =>
    (raw.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params) as Array<{ detail: string }>)
      .map((r) => r.detail)
      .join(" | ");

  const recentGoodPlan = explain(
    "SELECT event_id FROM atomic_events WHERE derived_tstamp >= ? ORDER BY derived_tstamp DESC, collector_tstamp DESC LIMIT 15",
    "2026-12-01"
  );
  assert.ok(recentGoodPlan.includes("idx_atomic_derived_tstamp"), `Expected idx_atomic_derived_tstamp, got: ${recentGoodPlan}`);
  assert.ok(!recentGoodPlan.includes("TEMP B-TREE"), `Unexpected temp sort in recentGood: ${recentGoodPlan}`);

  const recentBadPlan = explain(
    "SELECT id FROM bad_events WHERE collector_tstamp >= ? ORDER BY collector_tstamp DESC LIMIT 15",
    "2026-12-01"
  );
  assert.ok(recentBadPlan.includes("idx_bad_collector_tstamp"), `Expected idx_bad_collector_tstamp, got: ${recentBadPlan}`);
  assert.ok(!recentBadPlan.includes("TEMP B-TREE"), `Unexpected temp sort in recentBad: ${recentBadPlan}`);

  const breakdownPlan = explain(
    `SELECT geo_country, dvce_type, br_family, refr_medium, COUNT(*),
            SUM(CASE WHEN ctx_cheatsheet_version IS NOT NULL THEN 1 ELSE 0 END),
            MAX(CASE WHEN ctx_cheatsheet_version IS NOT NULL THEN derived_tstamp END)
     FROM atomic_events WHERE event_date >= ? GROUP BY geo_country, dvce_type, br_family, refr_medium`,
    "2026-12-01"
  );
  assert.ok(
    breakdownPlan.includes("COVERING INDEX idx_atomic_event_date_breakdowns"),
    `Expected covering index for breakdowns, got: ${breakdownPlan}`
  );

  raw.close();
});
