import { parseEnv } from "./parser.js";
import type { EnvEntry } from "./types.js";

// ── Types ──────────────────────────────────────────────────────────────────

export interface SchemaOptions {
  title?: string;
  description?: string;
  strict?: boolean;
  includeExamples?: boolean;
}

// ── Type inference ─────────────────────────────────────────────────────────

function inferType(key: string, value: string, empty: boolean): {
  type: string;
  format?: string;
  minimum?: number;
  maximum?: number;
} {
  if (empty) {
    return { type: "string" };
  }

  const lowerKey = key.toLowerCase();

  // Port detection: key is "PORT" or ends with "_PORT"
  if (lowerKey === "port" || lowerKey.endsWith("_port")) {
    return { type: "integer", minimum: 1, maximum: 65535 };
  }

  // Boolean
  if (value === "true" || value === "false") {
    return { type: "boolean" };
  }

  // Integer: optional leading minus, digits only, no decimal
  if (/^-?\d+$/.test(value)) {
    return { type: "integer" };
  }

  // Float / number: optional sign, digits with a decimal point
  if (/^-?\d+\.\d+$/.test(value)) {
    return { type: "number" };
  }

  // URL: has ://
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(value)) {
    return { type: "string", format: "uri" };
  }

  // Email: simple heuristic
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
    return { type: "string", format: "email" };
  }

  return { type: "string" };
}

// ── Schema generation ──────────────────────────────────────────────────────

export function generateSchema(
  content: string | EnvEntry[],
  options?: SchemaOptions,
): object {
  const opts: Required<SchemaOptions> = {
    title: options?.title ?? "Environment Variables",
    description: options?.description ?? "Schema for environment variables",
    strict: options?.strict ?? false,
    includeExamples: options?.includeExamples ?? false,
  };

  const entries: EnvEntry[] =
    typeof content === "string" ? parseEnv(content).entries : content;

  const properties: Record<string, object> = {};
  const required: string[] = [];

  for (const entry of entries) {
    const { key, value, sensitive, empty } = entry;
    const inferred = inferType(key, value, empty);

    const prop: Record<string, unknown> = { type: inferred.type };

    if (inferred.format) prop.format = inferred.format;
    if (inferred.minimum !== undefined) prop.minimum = inferred.minimum;
    if (inferred.maximum !== undefined) prop.maximum = inferred.maximum;

    if (sensitive) {
      prop.description = "Secret value — provide your own";
    }

    if (opts.includeExamples && !sensitive && !empty) {
      // Provide the raw value as an example; cast to correct type
      let example: unknown = value;
      if (inferred.type === "integer") example = parseInt(value, 10);
      else if (inferred.type === "number") example = parseFloat(value);
      else if (inferred.type === "boolean") example = value === "true";
      prop.examples = [example];
    }

    properties[key] = prop;
    required.push(key);
  }

  const schema: Record<string, unknown> = {
    $schema: "http://json-schema.org/draft-07/schema#",
    type: "object",
    title: opts.title,
    description: opts.description,
    properties,
  };

  if (opts.strict) {
    schema.required = required;
  }

  return schema;
}

export function generateSchemaString(
  content: string | EnvEntry[],
  options?: SchemaOptions,
): string {
  return JSON.stringify(generateSchema(content, options), null, 2);
}
