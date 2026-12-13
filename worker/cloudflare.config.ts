import { bindings, defineConfig, triggers } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

const D1_DATABASE_NAME = "snowplow-cheatsheet-db";
// The database `cf dev` uses on this machine. `cf d1 migrations apply --local` only takes a
// database ID, so the local database gets a fixed one (not a real database: zeros on purpose).
// A deployed Worker finds its database by name. scripts/migrate.mjs reads both constants.
const LOCAL_D1_DATABASE_ID = "00000000-0000-4000-8000-000000000000";

// The Cloudflare account the Worker and its database live in. The login reaches more than one
// account, and cf refuses to pick one when it can't ask. Not a secret. CLOUDFLARE_ACCOUNT_ID
// still takes precedence, but a deploy fails if the two differ.
const ACCOUNT_ID = "718b76b5d127bd37c38d1c734b16f1f0";

export default defineConfig(({ mode }) => ({
  accountId: ACCOUNT_ID,
  worker: {
    name: "snowplow-cheatsheet",
    compatibilityDate: "2026-12-13",
    entrypoint,
    assets: {
      notFoundHandling: "single-page-application",
      runWorkerFirst: [
        "/t/*",
        "/i",
        "/com.snowplowanalytics.snowplow/*",
        "/api/*",
      ],
    },
    env: {
      DB: bindings.d1(
        mode === "development"
          ? { name: D1_DATABASE_NAME, id: LOCAL_D1_DATABASE_ID }
          : { name: D1_DATABASE_NAME }
      ),
      ASSETS: bindings.assets(),
      // Per client: 120 collector requests a minute. The page sends about 6 a minute while it is
      // open (page pings) plus one per interaction.
      COLLECTOR_RATE_LIMIT: bindings.rateLimit({
        namespace: "1001",
        simple: { limit: 120, period: 60 },
      }),
      // Mixed into the daily session hash. Required. Set it with `npm run deploy:new-salt`
      // (see README). Never commit the value. `cf deploy --dry-run` passes without it; whether
      // a real deploy refuses a missing salt is not tested yet (README, "Deploying"). Without a
      // salt the Worker still runs and leaves the IP address out of the hash.
      SESSION_HASH_SALT: bindings.secret(),
    },
    triggers: [
      triggers.scheduled({ schedule: "0 * * * *" }),
    ],
    observability: {
      enabled: true,
      headSamplingRate: 1,
      logs: {
        enabled: true,
        headSamplingRate: 1,
        persist: true,
        invocationLogs: true,
      },
      traces: {
        enabled: true,
        headSamplingRate: 0.2,
        persist: true,
      },
    },
  },
}));
