import {
  IGLU_SCHEMA_REGISTRY,
  IGLU_SCHEMA_ROLES,
  type IgluSchemaRole,
  type JsonSchemaProperty,
} from "./schemaRegistry.ts";
import type { ParsedIgluUri, SelfDescribingJson } from "./types.ts";

const IGLU_URI_REGEX =
  /^iglu:([a-zA-Z0-9._-]+)\/([a-zA-Z0-9_-]+)\/([a-zA-Z0-9_-]+)\/([1-9][0-9]*)-(0|[1-9][0-9]*)-(0|[1-9][0-9]*)$/;

export function parseIgluUri(uri: string): ParsedIgluUri | null {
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
      errors.push(`$.${key}: expected type ${allowed.join("|")}, got ${value === null ? "null" : typeof value}`);
      return errors;
    }
  }

  if (value === null) {
    return errors;
  }

  if (spec.enum && !spec.enum.includes(value)) {
    errors.push(`$.${key}: value ${JSON.stringify(value)} is not in enum [${spec.enum.join(", ")}]`);
  }

  if (typeof value === "string") {
    const codePointLength = Array.from(value).length;
    if (spec.minLength !== undefined && codePointLength < spec.minLength) {
      errors.push(`$.${key}: length ${codePointLength} is shorter than minLength ${spec.minLength}`);
    }
    if (spec.maxLength !== undefined && codePointLength > spec.maxLength) {
      errors.push(`$.${key}: length ${codePointLength} exceeds maxLength ${spec.maxLength}`);
    }
    if (spec.pattern !== undefined && !new RegExp(spec.pattern).test(value)) {
      errors.push(`$.${key}: value does not match pattern ${spec.pattern}`);
    }
  }

  if (typeof value === "number") {
    if (spec.minimum !== undefined && value < spec.minimum) {
      errors.push(`$.${key}: value ${value} is less than minimum ${spec.minimum}`);
    }
    if (spec.maximum !== undefined && value > spec.maximum) {
      errors.push(`$.${key}: value ${value} exceeds maximum ${spec.maximum}`);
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
      errors: [`Invalid Iglu SchemaVer URI: ${record.schema}`],
    };
  }

  const schema = IGLU_SCHEMA_REGISTRY[record.schema];
  if (!schema) {
    return {
      valid: false,
      parsedUri,
      errors: [`Schema resolution failure: ${record.schema} not found in Iglu registry`],
    };
  }

  const registeredRole = IGLU_SCHEMA_ROLES[record.schema];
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
    if (!(requiredKey in data) || data[requiredKey] === undefined) {
      errors.push(`$.${requiredKey}: required property missing`);
    }
  }

  for (const [key, value] of Object.entries(data)) {
    const spec = schema.properties[key];
    if (!spec) {
      if (schema.additionalProperties === false) {
        errors.push(`$.${key}: additional property not allowed by ${parsedUri.name}/${parsedUri.version}`);
      }
      continue;
    }
    errors.push(...validateProperty(key, value, spec));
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
