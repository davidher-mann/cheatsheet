import { bindings, defineConfig, triggers } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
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
      DB: bindings.d1({ name: "snowplow-cheatsheet-db" }),
      ASSETS: bindings.assets(),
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
});
