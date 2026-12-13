export interface JsonSchemaProperty {
  type?: string | string[];
  description?: string;
  enum?: unknown[];
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  pattern?: string;
}

export interface IgluJsonSchema {
  $schema?: string;
  description?: string;
  self: {
    vendor: string;
    name: string;
    format: string;
    version: string;
  };
  type: "object";
  properties: Record<string, JsonSchemaProperty>;
  required?: string[];
  additionalProperties?: boolean;
}

/**
 * Embedded mirror of iglu/schemas/digital.hermann/* plus standard Snowplow web contexts.
 * Verified for exact parity against the filesystem iglu/ registry in worker/test/pipeline.test.ts
 * so both Snowplow Micro (filesystem Iglu) and Cloudflare Workers (zero-FS isolate) stay in sync.
 */
export const IGLU_SCHEMA_REGISTRY: Record<string, IgluJsonSchema> = {
  "iglu:digital.hermann/cheatsheet_search/jsonschema/1-0-0": {
    $schema: "http://iglucentral.com/schemas/com.snowplowanalytics.self-desc/schema/jsonschema/1-0-0#",
    description: "Self-describing event fired when a visitor searches the Snowplow Tracker Protocol cheatsheet",
    self: {
      vendor: "digital.hermann",
      name: "cheatsheet_search",
      format: "jsonschema",
      version: "1-0-0",
    },
    type: "object",
    properties: {
      search_term: {
        type: "string",
        description: "Sanitized, lowercased non-empty search token (truncated to 48 chars; PII-like queries redacted to '[redacted]')",
        minLength: 1,
        maxLength: 48,
      },
      query_length: {
        type: "integer",
        description: "Length of the visitor's search input",
        minimum: 1,
        maximum: 200,
      },
      result_count: {
        type: "integer",
        description: "Total matching parameters shown after filtering",
        minimum: 0,
        maximum: 500,
      },
      matching_categories: {
        type: "integer",
        description: "Number of categories with at least one matching parameter",
        minimum: 0,
        maximum: 100,
      },
      is_zero_result: {
        type: "boolean",
        description: "True when the query returned zero matching parameters",
      },
    },
    required: [
      "search_term",
      "query_length",
      "result_count",
      "matching_categories",
      "is_zero_result",
    ],
    additionalProperties: false,
  },

  "iglu:digital.hermann/parameter_interaction/jsonschema/1-0-0": {
    $schema: "http://iglucentral.com/schemas/com.snowplowanalytics.self-desc/schema/jsonschema/1-0-0#",
    description: "Self-describing event fired when a visitor interacts with a Snowplow parameter entry",
    self: {
      vendor: "digital.hermann",
      name: "parameter_interaction",
      format: "jsonschema",
      version: "1-0-0",
    },
    type: "object",
    properties: {
      action: {
        type: "string",
        description: "Type of interaction performed on the parameter",
        enum: ["expand", "collapse", "copy_value", "doc_click"],
      },
      category_title: {
        type: "string",
        description: "Parent category title from the cheatsheet",
        minLength: 1,
        maxLength: 120,
      },
      parameter_name: {
        type: "string",
        description: "Snowplow Tracker Protocol parameter key (e.g. e, eid, ue_px, cx)",
        minLength: 1,
        maxLength: 64,
      },
      subcategory_title: {
        type: "string",
        description: "Human-readable parameter title",
        minLength: 1,
        maxLength: 160,
      },
      copied_field: {
        type: ["string", "null"],
        description: "Row label copied from the info table (e.g. parameter, column_name, example value)",
        maxLength: 64,
      },
    },
    required: [
      "action",
      "category_title",
      "parameter_name",
      "subcategory_title",
    ],
    additionalProperties: false,
  },

  "iglu:digital.hermann/bulk_action/jsonschema/1-0-0": {
    $schema: "http://iglucentral.com/schemas/com.snowplowanalytics.self-desc/schema/jsonschema/1-0-0#",
    description: "Self-describing event fired when a visitor triggers a bulk UI action",
    self: {
      vendor: "digital.hermann",
      name: "bulk_action",
      format: "jsonschema",
      version: "1-0-0",
    },
    type: "object",
    properties: {
      action: {
        type: "string",
        description: "Bulk UI control invoked",
        enum: [
          "expand_all",
          "collapse_all",
          "clear_search",
          "open_usage_dashboard",
          "open_official_docs",
          "open_github",
        ],
      },
    },
    required: ["action"],
    additionalProperties: false,
  },

  "iglu:digital.hermann/cheatsheet_context/jsonschema/1-0-0": {
    $schema: "http://iglucentral.com/schemas/com.snowplowanalytics.self-desc/schema/jsonschema/1-0-0#",
    description: "Global Snowplow entity attached to every cheatsheet event describing application state",
    self: {
      vendor: "digital.hermann",
      name: "cheatsheet_context",
      format: "jsonschema",
      version: "1-0-0",
    },
    type: "object",
    properties: {
      cheatsheet_version: {
        type: "string",
        description: "Semantic version of the cheatsheet dataset",
        minLength: 1,
        maxLength: 32,
      },
      theme: {
        type: "string",
        description: "Active UI theme",
        enum: ["dark", "light"],
      },
      view: {
        type: "string",
        description: "Current application route view",
        enum: ["cheatsheet", "decode", "usage", "not_found"],
      },
      active_filter_length: {
        type: "integer",
        description: "Character length of the current search filter",
        minimum: 0,
        maximum: 200,
      },
      visible_parameter_count: {
        type: "integer",
        description: "Number of parameters currently visible in the cheatsheet",
        minimum: 0,
        maximum: 500,
      },
    },
    required: [
      "cheatsheet_version",
      "theme",
      "view",
      "active_filter_length",
      "visible_parameter_count",
    ],
    additionalProperties: false,
  },

  "iglu:com.snowplowanalytics.snowplow/web_page/jsonschema/1-0-0": {
    self: {
      vendor: "com.snowplowanalytics.snowplow",
      name: "web_page",
      format: "jsonschema",
      version: "1-0-0",
    },
    type: "object",
    properties: {
      id: {
        type: "string",
        minLength: 36,
        maxLength: 36,
      },
    },
    required: ["id"],
    additionalProperties: false,
  },

  "iglu:com.snowplowanalytics.snowplow/browser_context/jsonschema/2-0-0": {
    self: {
      vendor: "com.snowplowanalytics.snowplow",
      name: "browser_context",
      format: "jsonschema",
      version: "2-0-0",
    },
    type: "object",
    properties: {
      viewport: { type: "string", maxLength: 32 },
      documentSize: { type: "string", maxLength: 32 },
      resolution: { type: "string", maxLength: 32 },
      colorDepth: { type: "integer", minimum: 0 },
      devicePixelRatio: { type: "number", minimum: 0 },
      cookiesEnabled: { type: "boolean" },
      online: { type: "boolean" },
      browserLanguage: { type: "string", maxLength: 32 },
      documentLanguage: { type: "string", maxLength: 32 },
      webdriver: { type: "boolean" },
      deviceMemory: { type: ["number", "null"] },
      hardwareConcurrency: { type: ["integer", "null"] },
      tabId: { type: ["string", "null"], maxLength: 64 },
    },
    required: [],
    additionalProperties: true,
  },
};

export type IgluSchemaRole = "event" | "entity";

export const IGLU_SCHEMA_ROLES: Record<string, IgluSchemaRole> = {
  "iglu:digital.hermann/cheatsheet_search/jsonschema/1-0-0": "event",
  "iglu:digital.hermann/parameter_interaction/jsonschema/1-0-0": "event",
  "iglu:digital.hermann/bulk_action/jsonschema/1-0-0": "event",
  "iglu:digital.hermann/cheatsheet_context/jsonschema/1-0-0": "entity",
  "iglu:com.snowplowanalytics.snowplow/web_page/jsonschema/1-0-0": "entity",
  "iglu:com.snowplowanalytics.snowplow/browser_context/jsonschema/2-0-0": "entity",
};

export const CUSTOM_SCHEMA_URIS = Object.keys(IGLU_SCHEMA_REGISTRY).filter((uri) =>
  uri.startsWith("iglu:digital.hermann/")
);
