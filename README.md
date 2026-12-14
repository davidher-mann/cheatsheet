# Snowplow Tracker Protocol Cheat Sheet

A non-official, searchable cheat sheet of the [Snowplow Tracker Protocol](https://docs.snowplow.io/docs/fundamentals/canonical-event/): the main payload parameters with their type, warehouse column and an example value.

<img src="src/images/cheatsheet.png" alt="Screenshot of the Snowplow Tracker Protocol cheat sheet">

- Search parameters, column names, examples and descriptions; matches are highlighted and opened.
- The search is kept in the URL (`/?q=tr_tt`, `/?q=column:page_url`), so a search can be shared as a link. The page can be added to the browser as a search engine: Firefox offers it from the address bar (`public/opensearch.xml`); in Chrome add it under Settings → Search engine → Site search with the URL `…/?q=%s`.
- Click any value to copy it. An open parameter offers **Copy link**, a link to the page filtered to that parameter (`/?q=parameter:tna`). Press <kbd>/</kbd> to jump to the search, <kbd>Esc</kbd> to clear it.
- **Decode a tracker request** at `/decode`: paste a GET collector URL, a query string or a POST body (`payload_data`, one event or an array of events) and see every field with its title, warehouse column, raw and decoded value, the self-describing event and entities (Base64 `ue_px`/`cx` or JSON `ue_pr`/`co`) with their schema and column names, and warnings for unknown or missing parameters. A request pasted into the search offers to open it there. It runs in the browser, and a payload is never sent anywhere or put in the URL (not even in `?q=`). For schemas from Iglu Central, **Show schema** loads the JSON Schema from [Iglu Central on GitHub](https://github.com/snowplow/iglu-central) on a click, sending only the schema's name; private schemas get no such button.
- Light and dark mode.
- The site tracks its own usage with Snowplow and shows the result at **`/usage`** (see [Usage analytics](#usage-analytics)).

Built with React, TypeScript and Tailwind CSS, based on the [Tailwind Components cheat sheet](https://github.com/tailwindcomponents/cheatsheet).

## Project setup
```
npm install
```
Use Node 24, the version CI runs on. On Node 22 the install step of CI (`npm ci`) did not pass.

### Compiles and hot-reloads for development
```
npm start
```
The cheat sheet runs at `http://localhost:3000`. No collector is attached there, so `/usage` enters **Local Session Mode** and shows the events captured from your own browser's tracker.

### Compiles and minifies for production
```
npm run build
```

### For AI agents and scripts
`npm run build` also writes machine-readable copies of the cheat sheet (see `scripts/build-llms.js`):

- `/llms.txt`: a short index in the [llms.txt](https://llmstxt.org) format
- `/llms-full.txt`: every parameter as Markdown
- `/cheatsheet.json`: the data the page is built from

`public/_headers` lets any site fetch them (CORS).

### Iglu Central vendors
`/decode` offers **Show schema** only for vendors that have schemas in Iglu Central, listed in `src/modules/iglu-central-vendors.json`. To refresh the list, run `npm run update-iglu-vendors` and commit the file.

### Link preview image
`public/og-image.png` is the image shown when the site's URL is shared (`og:image` and `twitter:image` in `public/index.html`). It is a screenshot of `public/og-image.html`, taken with a 1200 × 630 viewport. After changing that page, take the screenshot again.

## Usage analytics

The site eats its own cooking: it tracks its own usage with first-party, cookieless `@snowplow/browser-tracker` instrumentation, validates every event against versioned **Iglu JSON Schemas (`SchemaVer 1-0-0`)** inside a **Cloudflare Worker**, persists canonical `atomic_events` and quarantined `bad_events` into **Cloudflare D1 (SQLite)**, and surfaces everything live at **`/usage`**, including an interactive **Tracker Protocol v2 Inspector** and **Bad-Event Quarantine Lab**.

### Architecture overview

```text
Browser (@snowplow/browser-tracker v4, cookieless, BSD-3-Clause)
  │  First-party POST /t/v2 (Snowplow Tracker Protocol v2 JSON batches + SP-Anonymous: *)
  │  + Custom BrowserPlugin mirroring live TP2 payloads to /usage Inspector
  ▼
Cloudflare Worker (worker/src/index.ts, cf CLI + Workers Static Assets)
  ├── Serves the untouched CRA React 17 SPA build (../build) with SPA fallback
  ├── TP2 Parser (POST /t/v2, /com.snowplowanalytics.snowplow/tp2, GET /i; app_id allowlist)
  ├── Edge Enrichments (derived_tstamp clock-drift, request.cf Geo, UA, Referer, salted SHA-256 of the tracker's in-memory session id)
  ├── Strict Iglu SchemaVer Validator (iglu/schemas/digital.hermann/*, event vs. entity role enforcement)
  │     ├── Valid   ──▶ Cloudflare D1 (SQLite): atomic_events
  │     └── Invalid ──▶ Cloudflare D1 (SQLite): bad_events (schema_violations / adapter_failures / enrichment_failures)
  ├── Hourly Cron Trigger ──▶ Modeled daily_rollups + bounded 90-day retention pruning
  └── GET /api/usage/overview (daily_rollups + live today, edge-cached 30s) ──▶ /usage React Dashboard

CI / Local Verification (GitHub Actions + Docker Compose)
  └── Official Snowplow Micro validates every custom Iglu schema on every PR
```

### What the public dashboard can and cannot show

`/usage` and `/api/usage/overview` are public, and anyone can post events to the collector. The collector therefore decides what may appear there:

- **Visits, not people.** The tracker keeps a random session id in memory (no cookie, no storage): it lasts for one page load. The collector stores only a salted hash of it, so "Daily visits" counts page loads. The IP address is never stored; it is used once per request as the key of the rate limiter.
- **No query strings.** The page keeps the search in `?q=`. The tracker sends page URL and referrer without query string and fragment, and the collector cuts them again from `url` and `refr` before a bad event is stored.
- **Nothing from `/decode`.** Opening the page is tracked as a page view; what is pasted or decoded there is not tracked in any form. A request pasted into the search is never treated as a search.
- **Search terms** are sanitized in the browser and again by the collector: anything that looks like an e-mail, a URL or a long number, or uses characters a search of the cheat sheet doesn't need, becomes `[redacted]`.
- **Parameter, category and copied field** must name something that is on the cheat sheet (`src/modules/cheatsheet.json`); otherwise the event is quarantined.
- **Bad events** are published with their failure type, schema and error only. The raw payload stays in D1 for debugging. Validation errors don't repeat what the sender wrote: no values, no undeclared property names, no schema names the collector doesn't know.
- **Schemas and pages by name only when known.** A schema that is not in the registry shows as `(unregistered schema)`, a path that is not one of the site's pages as `/(other)`.
- **Abuse limits.** 120 collector requests a minute per client (`COLLECTOR_RATE_LIMIT` in `worker/cloudflare.config.ts`), 64 KB per request, 25 events per batch, 4 KB per stored event JSON. A body that is not a batch of this site's events is refused without a database write.

See [docs/snowplow-edge-architecture.md](docs/snowplow-edge-architecture.md) for the full feasibility analysis, including why **Snowplow Mini** (EOL November 11, 2026; OpenSearch + Postgres ~8 GB RAM, no SQLite) and **Snowplow Micro in production** (SLULA non-production license) were rejected in favor of this architecture.

### Iglu data contracts (`iglu/`)

All custom events and entities follow Snowplow **SchemaVer (`1-0-0`)** with `additionalProperties: false`:

| Schema URI | Kind | Purpose |
| :--- | :--- | :--- |
| `iglu:digital.hermann/cheatsheet_search/jsonschema/1-0-0` | Self-describing event | Debounced, PII-sanitized search queries & zero-result content gaps |
| `iglu:digital.hermann/parameter_interaction/jsonschema/1-0-0` | Self-describing event | Expand/collapse parameter cards, clipboard copies (`copied_field`), doc clicks |
| `iglu:digital.hermann/bulk_action/jsonschema/1-0-0` | Self-describing event | Page controls (`expand_all`, `collapse_all`, `clear_search`, navigation) |
| `iglu:digital.hermann/cheatsheet_context/jsonschema/1-0-0` | Global entity (context) | Attached to every event (`pv`, `pp`, `ue`) with version, theme, view & filter state |

### Full stack locally (CRA build + Cloudflare Worker + local D1 SQLite)
```bash
npm run build
npm --prefix worker install
npm --prefix worker run db:migrate:local
npm --prefix worker run dev
```
Then open the local Worker URL printed by `cf dev`, interact with the cheat sheet, and visit `/usage` (including the **Interactive Iglu Validation & Bad-Event Lab**).

`cf dev` starts without the `SESSION_HASH_SALT` secret and prints a warning that it is missing (observed with `cf` 1.1.0). Without a salt the collector leaves the IP address out of the session hash: senders without the tracker's session id (scripts, curl) are then counted per user agent and day, visits from the page as usual. Optional: to count script traffic per IP locally, put the line `SESSION_HASH_SALT=local-dev` into `worker/.dev.vars` (git-ignored; `cf dev` was observed to load it).

### Verify Iglu schemas against official Snowplow Micro
```bash
docker compose -f snowplow-micro/docker-compose.yml up -d
node scripts/verify-micro.mjs
docker compose -f snowplow-micro/docker-compose.yml down
```

### Testing & verification

```bash
# Frontend unit & component tests (Jest + React Testing Library)
CI=true npm test -- --watchAll=false

# Verify Snowplow documentation links in cheatsheet.json
npm run check-docs

# Worker TypeScript check + real-SQLite end-to-end pipeline & Iglu parity tests
npm --prefix worker run typecheck
npm --prefix worker test

# Full production build (CRA static assets + Cloudflare Worker bundle)
npm run build && npm --prefix worker run build
```

### Deploying to Cloudflare ($0 free tier)

1. Authenticate with the Cloudflare CLI (`cf`):
   ```bash
   npx --prefix worker cf auth login
   ```
2. Create the D1 database (once) and apply migrations:
   ```bash
   (cd worker && npx cf d1 create --name snowplow-cheatsheet-db)
   npm --prefix worker run db:migrate:remote
   ```
   Run `cf` from `worker/` (the npm scripts do): that is where it finds `cloudflare.config.ts` and the `accountId` pinned there. From anywhere else, a login that reaches more than one account has no account to use.
   `cf d1 migrations apply` takes a database ID, not a name. `db:migrate:remote` looks the ID up by the database's name; to skip the lookup, pass it: `npm --prefix worker run db:migrate:remote -- <DATABASE_ID>` (or set `D1_DATABASE_ID`). `db:migrate:local` uses the fixed ID that `worker/cloudflare.config.ts` gives the local database in development mode.
3. Build the CRA frontend and deploy the Worker + Static Assets. The first deploy also creates the salt of the session hash:
   ```bash
   npm run build
   npm --prefix worker run deploy:new-salt
   ```
   `SESSION_HASH_SALT` is declared in `worker/cloudflare.config.ts` as a secret the Worker requires. `deploy:new-salt` (`worker/scripts/deploy-with-new-salt.sh`) creates a random value, passes it to `cf deploy --secrets-file` in a temporary file outside the repository and deletes the file. The value is never printed and no copy is kept: nobody needs to know it. The same command is meant for replacing the salt later; visits of that day can then be counted twice, nothing else changes. Afterwards the secret must be listed (names only; run in `worker/`):
   ```bash
   npx cf workers secrets list --worker snowplow-cheatsheet
   ```
4. Later deploys:
   ```bash
   npm run build
   npm --prefix worker run deploy
   ```
   The stored secret is expected to stay: Cloudflare's documentation says for Wrangler that secrets a deploy does not upload "are preserved from the previous version". For `cf` this has not been observed yet. Until it has, repeat the `secrets list` check after every deploy, and run `deploy:new-salt` again if `SESSION_HASH_SALT` is missing.

What is known about the required secret so far (`cf` 1.1.0; the collector has not been deployed yet):

- **Observed:** `npm --prefix worker run deploy:new-salt -- --dry-run --no-provision` accepts the secrets file and lists `env.SESSION_HASH_SALT ("(hidden)")` among the bindings. Nothing is uploaded.
- **Observed:** `cf deploy --dry-run` and `cf workers versions create --dry-run` pass without the secret and don't mention it. A dry run does not tell whether the salt is set.
- **Cloudflare's documentation, not observed yet:** for Wrangler, a deploy "will fail with a clear error if any required secrets are not configured on the Worker". Whether `cf deploy` refuses a deploy without the salt is checked at the first deploy. Until then, rely on the `secrets list` check.
- **Tested** (`worker/test/pipeline.test.ts`): a Worker without the salt keeps accepting events and never puts an IP address into the session hash.
