#!/usr/bin/env node
/**
 * End-to-end Snowplow Micro schema verification harness.
 *
 * Sends real Snowplow Tracker Protocol v2 payloads covering `pv`, `pp`,
 * `web_page/1-0-0`, and all custom `iglu:digital.hermann/*` schemas
 * (plus intentional event and entity schema violations) to an official
 * Snowplow Micro instance, then asserts /micro/all and /micro/bad reasons.
 *
 * Usage:
 *   docker compose -f snowplow-micro/docker-compose.yml up -d
 *   node scripts/verify-micro.mjs
 */

const MICRO_URL = (process.env.MICRO_URL || "http://localhost:9090").replace(/\/+$/, "");

function b64url(obj) {
  return Buffer.from(JSON.stringify(obj), "utf8")
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function makeUuid(suffix) {
  return `11111111-2222-4333-8444-5555555555${suffix}`;
}

function makeContextEnvelope(entities) {
  return {
    // Matches @snowplow/tracker-core contexts envelope SchemaVer 1-0-0
    schema: "iglu:com.snowplowanalytics.snowplow/contexts/jsonschema/1-0-0",
    data: entities,
  };
}

const validWebPageEntity = {
  schema: "iglu:com.snowplowanalytics.snowplow/web_page/jsonschema/1-0-0",
  data: {
    id: makeUuid("aa"),
  },
};

const validCheatsheetContext = {
  schema: "iglu:digital.hermann/cheatsheet_context/jsonschema/1-0-0",
  data: {
    cheatsheet_version: "1.0.0",
    theme: "dark",
    view: "cheatsheet",
    active_filter_length: 5,
    visible_parameter_count: 12,
  },
};

const validContextEnvelope = makeContextEnvelope([
  validWebPageEntity,
  validCheatsheetContext,
]);

function makeBaseEvent(eidSuffix, eventType, extraFields = {}, contexts = validContextEnvelope) {
  const now = String(Date.now());
  return {
    e: eventType,
    eid: makeUuid(eidSuffix),
    dtm: now,
    stm: now,
    tv: "js-4.10.3-ci",
    tna: "spCheatsheet",
    aid: "snowplow-cheatsheet",
    p: "web",
    url: "https://cheatsheet.hermann.digital/",
    page: "Snowplow Tracker Protocol Cheat Sheet",
    cx: b64url(contexts),
    ...extraFields,
  };
}

function makeUnstructEvent(eidSuffix, schema, data, contexts = validContextEnvelope) {
  return makeBaseEvent(
    eidSuffix,
    "ue",
    {
      ue_px: b64url({
        schema: "iglu:com.snowplowanalytics.snowplow/unstruct_event/jsonschema/1-0-0",
        data: { schema, data },
      }),
    },
    contexts
  );
}

async function waitForMicro(timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${MICRO_URL}/micro/all`);
      if (res.ok) return;
    } catch {
      // retry until ready
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Snowplow Micro did not become ready at ${MICRO_URL} within ${timeoutMs}ms`);
}

async function main() {
  await waitForMicro();

  const resetRes = await fetch(`${MICRO_URL}/micro/reset`, { method: "POST" });
  if (!resetRes.ok) {
    throw new Error(`Failed to reset Snowplow Micro: HTTP ${resetRes.status}`);
  }

  const validEvents = [
    makeBaseEvent("01", "pv"),
    makeBaseEvent("02", "pp", {
      pp_mix: "0",
      pp_max: "0",
      pp_miy: "0",
      pp_may: "640",
    }),
    makeUnstructEvent("03", "iglu:digital.hermann/cheatsheet_search/jsonschema/1-0-0", {
      search_term: "ue_px",
      query_length: 5,
      result_count: 1,
      matching_categories: 1,
      is_zero_result: false,
    }),
    makeUnstructEvent("04", "iglu:digital.hermann/parameter_interaction/jsonschema/1-0-0", {
      action: "copy_value",
      category_title: "Self-describing events",
      parameter_name: "ue_px",
      subcategory_title: "Event properties (Base64 encoded)",
      copied_field: "column_name",
    }),
    makeUnstructEvent("05", "iglu:digital.hermann/parameter_interaction/jsonschema/1-0-0", {
      action: "expand",
      category_title: "Self-describing events",
      parameter_name: "ue_px",
      subcategory_title: "Event properties (Base64 encoded)",
      copied_field: null,
    }),
    makeUnstructEvent("06", "iglu:digital.hermann/bulk_action/jsonschema/1-0-0", {
      action: "expand_all",
    }),
  ];

  const invalidContextEnvelope = makeContextEnvelope([
    validWebPageEntity,
    {
      schema: "iglu:digital.hermann/cheatsheet_context/jsonschema/1-0-0",
      data: {
        cheatsheet_version: "1.0.0",
        theme: "neon", // invalid enum
        active_filter_length: 0,
        visible_parameter_count: 10,
        // missing required `view`
      },
    },
  ]);

  const badEvents = [
    makeUnstructEvent("97", "iglu:digital.hermann/parameter_interaction/jsonschema/1-0-0", {
      action: "invalid_enum",
      category_title: "Self-describing events",
      extra_field: true,
    }),
    makeUnstructEvent("98", "iglu:digital.hermann/nonexistent_event/jsonschema/9-9-9", {
      note: "Unregistered schema version",
    }),
    makeBaseEvent("99", "pv", {}, invalidContextEnvelope),
  ];

  const postRes = await fetch(`${MICRO_URL}/com.snowplowanalytics.snowplow/tp2`, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=UTF-8" },
    body: JSON.stringify({
      schema: "iglu:com.snowplowanalytics.snowplow/payload_data/jsonschema/1-0-4",
      data: [...validEvents, ...badEvents],
    }),
  });

  if (!postRes.ok) {
    throw new Error(`Snowplow Micro rejected TP2 POST: HTTP ${postRes.status}`);
  }

  const summary = await (await fetch(`${MICRO_URL}/micro/all`)).json();
  console.log("Snowplow Micro summary:", JSON.stringify(summary));

  const badList = await (await fetch(`${MICRO_URL}/micro/bad`)).json();

  if (summary.good !== validEvents.length) {
    console.error("Unexpected bad rows:", JSON.stringify(badList, null, 2));
    throw new Error(`Expected ${validEvents.length} good events, got ${summary.good}`);
  }

  if (summary.bad !== badEvents.length || !Array.isArray(badList) || badList.length !== badEvents.length) {
    throw new Error(`Expected ${badEvents.length} bad events, got ${summary.bad}`);
  }

  const badReasons = badList.map((row) => JSON.stringify(row.errors ?? row));
  const expectedPatterns = [
    { label: "parameter_interaction schema violation", regex: /parameter_interaction/i },
    { label: "nonexistent_event/9-9-9 schema resolution failure", regex: /nonexistent_event/i },
    { label: "cheatsheet_context entity violation", regex: /cheatsheet_context/i },
  ];

  for (const check of expectedPatterns) {
    if (!badReasons.some((text) => check.regex.test(text))) {
      console.error("Actual /micro/bad rows:", JSON.stringify(badList, null, 2));
      throw new Error(`Missing expected /micro/bad reason for ${check.label}`);
    }
  }

  console.log(
    `Verified against official Snowplow Micro: ${summary.good} good events & ${summary.bad} quarantined bad events with expected Iglu failure reasons.`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
