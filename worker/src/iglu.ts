import {
  IGLU_SCHEMA_REGISTRY,
  IGLU_SCHEMA_ROLES,
  type IgluSchemaRole,
  type JsonSchemaProperty,
} from "./schemaRegistry.ts";
import type { ParsedIgluUri, SelfDescribingJson } from "./types.ts";

const IGLU_URI_REGEX =
  /^iglu:([a-zA-Z0-9._-]+)\/([a-zA-Z0-9_-]+)\/([a-zA-Z0-9_-]+)\/([1-9][0-9]*)-(0|[1-9][0-9]*)-(0|[1-9][0-9]*)$/;

export const UNREGISTERED_SCHEMA_KEY = "(unregistered schema)";

// The envelope schemas the tracker itself uses around events and entities.
const ENVELOPE_SCHEMAS: ReadonlySet<string> = new Set([
  "iglu:com.snowplowanalytics.snowplow/payload_data/jsonschema/1-0-4",
  "iglu:com.snowplowanalytics.snowplow/unstruct_event/jsonschema/1-0-0",
  "iglu:com.snowplowanalytics.snowplow/contexts/jsonschema/1-0-0",
]);

/**
 * The schema key kept with a bad event, which the public dashboard lists. A sender can name any
 * schema, so only schemas this collector knows are kept by name; anything else becomes one fixed
 * label. That also keeps the list of schemas on the dashboard short.
 */
export function publishableSchemaKey(schema: string | null | undefined): string | null {
  if (typeof schema !== "string" || schema.length === 0) return null;
  if (Object.hasOwn(IGLU_SCHEMA_REGISTRY, schema) || ENVELOPE_SCHEMAS.has(schema)) return schema;
  return UNREGISTERED_SCHEMA_KEY;
}

// Longest schema URI the collector accepts; real ones are far shorter.
export const MAX_IGLU_URI_LENGTH = 200;

// Property names are echoed in validation errors, which the public dashboard shows: only plain
// names are echoed, so a sender cannot put free text on the dashboard through a property name.
function safeKey(key: string): string {
  return /^[A-Za-z0-9_]{1,64}$/.test(key) ? key : "<invalid name>";
}

export function parseIgluUri(uri: string): ParsedIgluUri | null {
  if (uri.length > MAX_IGLU_URI_LENGTH) {
    return null;
  }
  const match = IGLU_URI_REGEX.exec(uri);
  if (!match) {
    return null;
  }
  return {
    uri,
    vendor: match[1],
    name: match[2],
    format: match[3],
    version: `${match[4]}-${match[5]}-${match[6]}`,
    model: Number(match[4]),
    revision: Number(match[5]),
    addition: Number(match[6]),
  };
}

export interface IgluValidationResult {
  valid: boolean;
  parsedUri: ParsedIgluUri | null;
  errors: string[];
}

function matchesType(value: unknown, expected: string): boolean {
  switch (expected) {
    case "string":
      return typeof value === "string";
    case "integer":
      return typeof value === "number" && Number.isInteger(value);
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "boolean":
      return typeof value === "boolean";
    case "null":
      return value === null;
    case "object":
      return typeof value === "object" && value !== null && !Array.isArray(value);
    case "array":
      return Array.isArray(value);
    default:
      return false;
  }
}

function validateProperty(
  key: string,
  value: unknown,
  spec: JsonSchemaProperty
): string[] {
  const errors: string[] = [];

  if (spec.type) {
    const allowed = Array.isArray(spec.type) ? spec.type : [spec.type];
    const matched = allowed.some((t) => matchesType(value, t));
    if (!matched) {
      errors.push(`$.${safeKey(key)}: expected type ${allowed.join("|")}, got ${value === null ? "null" : typeof value}`);
      return errors;
    }
  }

  if (value === null) {
    return errors;
  }

  if (spec.enum && !spec.enum.includes(value)) {
    errors.push(`$.${safeKey(key)}: value is not in enum [${spec.enum.join(", ")}]`);
  }

  if (typeof value === "string") {
    const codePointLength = Array.from(value).length;
    if (spec.minLength !== undefined && codePointLength < spec.minLength) {
      errors.push(`$.${safeKey(key)}: length ${codePointLength} is shorter than minLength ${spec.minLength}`);
    }
    if (spec.maxLength !== undefined && codePointLength > spec.maxLength) {
      errors.push(`$.${safeKey(key)}: length ${codePointLength} exceeds maxLength ${spec.maxLength}`);
    }
    if (spec.pattern !== undefined && !new RegExp(spec.pattern).test(value)) {
      errors.push(`$.${safeKey(key)}: value does not match pattern ${spec.pattern}`);
    }
  }

  if (typeof value === "number") {
    if (spec.minimum !== undefined && value < spec.minimum) {
      errors.push(`$.${safeKey(key)}: value ${value} is less than minimum ${spec.minimum}`);
    }
    if (spec.maximum !== undefined && value > spec.maximum) {
      errors.push(`$.${safeKey(key)}: value ${value} exceeds maximum ${spec.maximum}`);
    }
  }

  return errors;
}

export function validateSelfDescribingJson(
  payload: unknown,
  expectedRole?: IgluSchemaRole
): IgluValidationResult {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return {
      valid: false,
      parsedUri: null,
      errors: ["Self-describing JSON must be an object with 'schema' and 'data' keys"],
    };
  }

  const record = payload as Record<string, unknown>;
  if (typeof record.schema !== "string") {
    return {
      valid: false,
      parsedUri: null,
      errors: ["Missing or non-string 'schema' URI on self-describing payload"],
    };
  }

  const parsedUri = parseIgluUri(record.schema);
  if (!parsedUri) {
    return {
      valid: false,
      parsedUri: null,
      errors: ["Invalid Iglu SchemaVer URI on self-describing payload"],
    };
  }

  // A self-describing JSON is exactly { schema, data }: anything next to them would be stored unchecked.
  const extraEnvelopeKeys = Object.keys(record).filter((key) => key !== "schema" && key !== "data");
  if (extraEnvelopeKeys.length > 0) {
    return {
      valid: false,
      parsedUri,
      errors: ["Only 'schema' and 'data' are allowed on a self-describing payload"],
    };
  }

  // Own properties only: `registry["constructor"]` and the like must not resolve to Object.prototype.
  const schema = Object.hasOwn(IGLU_SCHEMA_REGISTRY, record.schema)
    ? IGLU_SCHEMA_REGISTRY[record.schema]
    : undefined;
  if (!schema) {
    return {
      valid: false,
      parsedUri,
      errors: ["Schema resolution failure: the schema is not in the Iglu registry"],
    };
  }

  const registeredRole = Object.hasOwn(IGLU_SCHEMA_ROLES, record.schema)
    ? IGLU_SCHEMA_ROLES[record.schema]
    : undefined;
  if (expectedRole && registeredRole && registeredRole !== expectedRole) {
    return {
      valid: false,
      parsedUri,
      errors: [
        `Schema role mismatch: ${record.schema} is registered as an ${registeredRole} schema and cannot be used as an ${expectedRole}`,
      ],
    };
  }

  if (!record.data || typeof record.data !== "object" || Array.isArray(record.data)) {
    return {
      valid: false,
      parsedUri,
      errors: [`${record.schema}: 'data' must be a JSON object`],
    };
  }

  const data = record.data as Record<string, unknown>;
  const errors: string[] = [];

  for (const requiredKey of schema.required || []) {
    if (!Object.hasOwn(data, requiredKey) || data[requiredKey] === undefined) {
      errors.push(`$.${requiredKey}: required property missing`);
    }
  }

  // Undeclared properties are counted, not named: their names are the sender's text.
  let additionalProperties = 0;
  for (const [key, value] of Object.entries(data)) {
    // Own properties only: without this, a property named "toString" or "constructor" would find
    // Object.prototype's function, count as declared, and slip past additionalProperties: false.
    const spec = Object.hasOwn(schema.properties, key) ? schema.properties[key] : undefined;
    if (!spec) {
      if (schema.additionalProperties === false) {
        additionalProperties += 1;
      }
      continue;
    }
    errors.push(...validateProperty(key, value, spec));
  }
  if (additionalProperties > 0) {
    errors.push(
      `${additionalProperties} additional ${additionalProperties === 1 ? "property" : "properties"} not allowed by ${parsedUri.name}/${parsedUri.version}`
    );
  }

  return {
    valid: errors.length === 0,
    parsedUri,
    errors,
  };
}

export function isSelfDescribingJson(value: unknown): value is SelfDescribingJson {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const obj = value as Record<string, unknown>;
  return (
    typeof obj.schema === "string" &&
    typeof obj.data === "object" &&
    obj.data !== null &&
    !Array.isArray(obj.data)
  );
}
