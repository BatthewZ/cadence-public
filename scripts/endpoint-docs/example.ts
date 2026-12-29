import type { Schema, Schemas } from "./spec";

export type ExampleOf = "request" | "reply";

const SAMPLE_ID = "550e8400-e29b-41d4-a716-446655440000";

const SAMPLE_BY_FORMAT: Record<string, string> = {
  uuid: SAMPLE_ID,
  uri: "https://example.com/hook",
  email: "alice@example.com",
  date: "2025-01-31",
  "date-time": "2025-01-31T00:00:00.000Z",
};

const SAMPLE_BY_NAME: Record<string, string> = {
  body: "Looks good to me!",
  color: "#22c55e",
  description: "Ready for review",
  email: "alice@example.com",
  filename: "report.pdf",
  id: SAMPLE_ID,
  mimeType: "application/pdf",
  name: "Website redesign",
  position: "a1",
  projectName: "Website redesign",
  ref: "user-1",
  slug: "website-redesign",
  tab: "board",
  taskGroupName: "In Progress",
  taskTitle: "Write the launch post",
  title: "Write the launch post",
  tosVersion: "1.0",
  userRef: "user-1",
};

const SAMPLE_COUNT = 3;

const LINE_WIDTH = 90;

function sampleText(name: string, format: string | undefined): string {
  if (format && format in SAMPLE_BY_FORMAT) return SAMPLE_BY_FORMAT[format];
  if (name in SAMPLE_BY_NAME) return SAMPLE_BY_NAME[name];
  if (/Ids?$/.test(name)) return SAMPLE_ID;
  if (/Name$/.test(name)) return "Alice Smith";
  throw new Error(`there is nothing to show for "${name}": give its schema an \`example\``);
}

export function formatJson(value: unknown, indent = ""): string {
  if (typeof value !== "object" || value === null) return JSON.stringify(value);
  const isList = Array.isArray(value);
  const [open, close] = isList ? "[]" : "{}";
  const entries = (inner: string) =>
    Object.entries(value).map(([key, item]) =>
      isList ? formatJson(item, inner) : `${JSON.stringify(key)}: ${formatJson(item, inner)}`
    );
  if (entries("").length === 0) return `${open}${close}`;

  const line = isList ? `[${entries("").join(", ")}]` : `{ ${entries("").join(", ")} }`;
  if (!line.includes("\n") && indent.length + line.length <= LINE_WIDTH) return line;
  const deeper = `${indent}  `;
  return `${open}\n${deeper}${entries(deeper).join(`,\n${deeper}`)}\n${indent}${close}`;
}

export function exampleOf(schemas: Schemas, schema: Schema, use: ExampleOf, name = ""): unknown {
  if ("example" in schema) return schema.example;
  if (schemas.withoutNull(schema).isNullable) return null;

  const value = schemas.valueOf(schema);
  if ("example" in value) return value.example;
  if (value.default !== undefined) return value.default;
  if (value.anyOf) return exampleOf(schemas, value.anyOf[0], use, name);
  if (value.enum) return value.enum[0];
  if (schemas.hasFields(value)) {
    const properties = [...schemas.allProperties(value)];
    const required = properties.filter(([, { isRequired }]) => isRequired);
    const shown = required.length === 0 && use === "request" ? properties.slice(0, 1) : required;
    const isPerson = properties.some(([field]) => field === "email" || field === "username");
    return Object.fromEntries(
      shown.map(([field, property]) => {
        const sample = isPerson && field === "name" ? "personName" : field;
        return [field, exampleOf(schemas, property.schema, use, sample)];
      })
    );
  }

  switch (value.type) {
    case "object":
      return {};
    case "array":
      return [exampleOf(schemas, value.items ?? {}, use, name)];
    case "boolean":
      return false;
    case "integer":
    case "number":
      return Math.max(value.minimum ?? 0, Math.min(SAMPLE_COUNT, value.maximum ?? SAMPLE_COUNT));
    case "null":
      return null;
    default:
      return sampleText(name, value.format);
  }
}
