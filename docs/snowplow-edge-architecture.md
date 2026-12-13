# Snowplow Edge Analytics Architecture & Feasibility Analysis

## Context & Goal

Turn `snowplow-cheatsheet` into a real-world showcase of Snowplow knowledge by tracking usage of the site itself and exposing a public analytics & data-quality dashboard at `/usage`, while:

1. Preserving the repository's existing frontend tech foundation (Create React App 5, React 17, React Router 5, Tailwind CSS 3, TypeScript 4.9).
2. Running on SQLite / Cloudflare infrastructure with zero operational overhead ($0/mo free tier).

---

## Why Snowplow Mini (and Micro in Production) Were Rejected

| Component | Technical & Licensing Reality | Decision |
| :--- | :--- | :--- |
| **Snowplow Mini** | Reached official **End of Life on November 11, 2026**. Bundles Scala Stream Collector, NSQ, Stream Enrich, Iglu Server (PostgreSQL), OpenSearch Loader, and OpenSearch (~8 GB RAM minimum). Cannot run on SQLite and has no native Cloudflare sink. | **Rejected** |
| **Snowplow Micro in Production** | Licensed under the **Snowplow Limited Use License Agreement (SLULA)** strictly for non-production testing/debugging. Stores events in memory by default (lost on restart/container scale-to-zero; optional PostgreSQL only). | **Rejected for prod; adopted for CI/CD** |
| **Cloudflare Worker TP2 Collector + D1 SQLite + Micro in CI** | Uses BSD-3-Clause `@snowplow/browser-tracker` on the client, implements Snowplow Tracker Protocol v2 + edge enrichments + strict Iglu SchemaVer validation on Cloudflare Workers, persists `atomic_events` and `bad_events` in Cloudflare D1 (SQLite), and validates every custom schema against official **Snowplow Micro** in GitHub Actions CI. | **Selected** |

---

## System Architecture

### 1. First-Party Cookieless Instrumentation (`src/tracking/`)
- Replaced legacy Google Tag Manager (`GTM-P9G2NLT`) in `public/index.html` with bundled `@snowplow/browser-tracker` (`v4`, BSD-3-Clause).
- Configured for **cookieless, anonymous tracking** (`anonymousTracking: { withServerAnonymisation: true, withSessionTracking: true }`, `stateStorageStrategy: 'none'`), automatically emitting `SP-Anonymous: *` on collector requests. The session id lives in memory only, so it lasts for one page load. The page URL is sent without query string and fragment.
- Sends Tracker Protocol v2 JSON batches (`payload_data/1-0-4`) to same-origin `/t/v2` to avoid third-party cookie restrictions and ad-blocker path filters.
- Registers a custom **Snowplow Browser Plugin** (`afterTrack`) to stream emitted TP2 payloads into an in-browser ring buffer (`src/tracking/eventLog.ts`) powering the live **TP2 Protocol Inspector** on `/usage`.
- Attaches `iglu:digital.hermann/cheatsheet_context/jsonschema/1-0-0` as a global entity on every event (`pv`, `pp`, `ue`), resets filter state on non-home routes, and enables Snowplow activity tracking (`page_ping` heartbeats every 10s) to measure genuine engaged time.

### 2. Edge Collector, Enricher & Iglu Validator (`worker/src/`)
- **Endpoints:** `POST /t/v2`, `POST /com.snowplowanalytics.snowplow/tp2`, `GET /i` (1×1 transparent GIF pixel), `GET /api/usage/overview`, `GET /api/health` (verifies D1 connectivity with `SELECT 1`). Unmatched `/api/*`, `/t/*`, `/com.snowplowanalytics.snowplow/*`, and disallowed methods return strict JSON `404`/`405` instead of falling through to the SPA.
- **CORS & Access Controls:** Restricts credentialed CORS to same-origin (or an explicit `ALLOWED_ORIGINS` env allowlist), permits `SP-Anonymous` on preflight, restricts `X-Snowplow-Debug: 1` responses to same-origin requests, and enforces `app_id === "snowplow-cheatsheet"` on collector writes (rejecting foreign `aid` values with zero D1 writes).
- **Static Assets:** `worker/vite.config.ts` packages CRA's `../build` directory via Workers Static Assets (`notFoundHandling: "single-page-application"`, `runWorkerFirst` for collector and API routes) and fails clearly during Worker builds if `../build/index.html` is missing.
- **Edge Enrichments (`worker/src/enrich.ts`):**
  - Canonical Snowplow `derived_tstamp` clock-drift adjustment (`collector_tstamp - (stm - dtm)`, clamped at 24h) with range guards against invalid/out-of-bounds timestamps and per-event error isolation inside batches.
  - Zero-MaxMind geolocation via Cloudflare `request.cf` (`country`, `continent`, `timezone`).
  - Anchored-hostname Referer classification (`direct`, `internal`, `search`, `social`, `referral`) and User-Agent parsing (`br_family`, `os_family`, `dvce_type`, including iOS `CriOS`/`FxiOS`/`EdgiOS` and `Chromium`).
  - Daily-salted SHA-256 ephemeral session hash via Web Crypto API keyed on `derived_tstamp` date (`event_date`) plus required `SESSION_HASH_SALT` secret (declared with `bindings.secret()` in `worker/cloudflare.config.ts`, set by `npm --prefix worker run deploy:new-salt`); the hashed value is the tracker's in-memory session id (`sid`), so the dashboard counts visits (page loads); senders without a `sid` fall back to the request seed, which never includes the client IP when `SP-Anonymous: *` is present (zero raw IP persistence). If the salt is missing at runtime (local development without `.dev.vars`, or a secret deleted by mistake), the request seed never includes the client IP either: senders without a `sid` are then counted per user agent and day, and no event is rejected.
- **Iglu Validation & Good/Bad Split (`worker/src/iglu.ts`):**
  - Enforces Snowplow's strict SchemaVer regex (`[1-9][0-9]*-(0|[1-9][0-9]*)-(0|[1-9][0-9]*)`), exact `payload_data`/`unstruct_event`/`contexts` envelope patterns, event vs. entity schema role separation, Unicode code point `minLength`/`maxLength`, required properties, types, enums, numeric bounds, and `additionalProperties: false`.
  - Parity between filesystem `iglu/schemas/digital.hermann/*` and `worker/src/schemaRegistry.ts` is enforced by automated unit tests (`worker/test/pipeline.test.ts`).
  - Valid events persist to `atomic_events`; invalid events persist to `bad_events` with `failure_type` (`schema_violations` | `adapter_failures` | `enrichment_failures`), `schema_key`, and sanitized error payloads.

### 3. Storage, Rollups & Quota Protection (`worker/migrations/0001_init.sql`, `worker/src/rollup.ts`, `worker/src/analytics.ts`)
- Indexed `atomic_events`, `bad_events`, and modeled `daily_rollups` tables in Cloudflare D1 (SQLite).
- Hourly Cron Trigger (`0 * * * *`) refreshes `daily_rollups`, prunes raw events older than 90 days in bounded `DELETE` batches, and logs structured errors if a scheduled run fails.
- Read API (`/api/usage/overview`) combines pre-aggregated historical `daily_rollups` with today's live D1 rows, normalizes `days` to `{7, 30, 90}`, counts attached `cheatsheet_context/1-0-0` entities alongside self-describing event schemas, edge-caches responses for 30s (`Cache-Control` + Cache API), and restricts/throttles `?fresh=1` to same-origin requests with cache refresh on recompute.
- Collector enforces bounded body streaming (`64 KB` max) and batch caps (`25` events/request).

### 4. Continuous Schema Verification with Official Snowplow Micro
- `snowplow-micro/docker-compose.yml` mounts `iglu/schemas/` directly into `snowplow/snowplow-micro`.
- `scripts/verify-micro.mjs` runs in `.github/workflows/ci.yml` on every push/PR, emitting `contexts/jsonschema/1-0-0`, `pv`, `pp`, `web_page/1-0-0`, `copied_field: null`, and all custom `iglu:digital.hermann/*` schemas, and asserting `/micro/bad` reasons for event violations, unknown schemas, and invalid `cheatsheet_context` entities.
