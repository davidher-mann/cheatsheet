import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  computeDerivedTimestamp,
  computeEphemeralSessionHash,
  parseReferer,
  parseUserAgent,
  processTP2Event,
} from "../src/enrich.ts";
import { parseIgluUri, validateSelfDescribingJson } from "../src/iglu.ts";
import worker from "../src/index.ts";
import { runHourlyRollupAndRetention } from "../src/rollup.ts";
import { CUSTOM_SCHEMA_URIS, IGLU_SCHEMA_REGISTRY } from "../src/schemaRegistry.ts";
import { MAX_PAYLOAD_BYTES, parseTP2PostBody } from "../src/tp2.ts";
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
function createSqliteD1(): { db: D1Database; raw: DatabaseSync } {
  const sqlite = new DatabaseSync(":memory:");
  const migrationSql = readFileSync(resolve(__dirname, "../migrations/0001_init.sql"), "utf8");
  sqlite.exec(migrationSql);

  const makeStatement = (sql: string, params: unknown[] = []): D1PreparedStatement => {
    const stmt = {
      bind(...values: unknown[]) {
        return makeStatement(sql, values);
      },
      async first<T = unknown>() {
        const prepared = sqlite.prepare(sql);
        const row = prepared.get(...(params as never[]));
        return (row ?? null) as T | null;
      },
      async all<T = unknown>() {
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
      const results = [];
      for (const s of statements) {
        results.push(await s.run());
      }
      return results;
    },
    async exec(sql: string) {
      sqlite.exec(sql);
      return { count: 1, duration: 0 };
    },
  } as unknown as D1Database;

  return { db, raw: sqlite };
}

function createTestEnv(db: D1Database, overrides?: Partial<Env>): Env {
  return {
    DB: db,
    ASSETS: {
      fetch: async () => new Response("<html>SPA</html>", { status: 200 }),
    } as unknown as Fetcher,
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
  assert.ok(invalid.errors.some((e) => e.includes("invalid_enum")));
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
