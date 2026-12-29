import { z } from "zod";

const LEAVES: ReadonlySet<string> = new Set([
  "string",
  "number",
  "int",
  "boolean",
  "null",
  "literal",
  "enum",
  "unknown",
  "any",
  "never",
]);

export function strictSchema(schema: z.core.$ZodType): z.ZodType {
  if (schema instanceof z.ZodObject) {
    const shape = Object.fromEntries(
      Object.entries(schema.shape as z.core.$ZodShape).map(([key, field]) => [
        key,
        strictSchema(field),
      ])
    );
    const { def } = schema;
    return schema.clone({ ...def, shape, catchall: def.catchall ?? z.never() });
  }
  if (schema instanceof z.ZodArray) {
    return schema.clone({ ...schema.def, element: strictSchema(schema.def.element) });
  }
  if (schema instanceof z.ZodNullable) {
    return schema.clone({ ...schema.def, innerType: strictSchema(schema.def.innerType) });
  }
  if (schema instanceof z.ZodOptional) {
    return schema.clone({ ...schema.def, innerType: strictSchema(schema.def.innerType) });
  }
  if (schema instanceof z.ZodUnion) {
    return schema.clone({ ...schema.def, options: schema.def.options.map(strictSchema) });
  }
  if (schema instanceof z.ZodRecord) {
    return schema.clone({ ...schema.def, valueType: strictSchema(schema.def.valueType) });
  }
  const { type } = schema._zod.def;
  if (!LEAVES.has(type)) {
    throw new Error(`strictSchema can't look inside a "${type}" schema: teach it to`);
  }
  return schema as z.ZodType;
}
