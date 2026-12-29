export type Schema = {
  $ref?: string;
  type?: string | string[];
  format?: string;
  description?: string;
  example?: unknown;
  default?: unknown;
  enum?: unknown[];
  pattern?: string;
  minimum?: number;
  exclusiveMinimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  minItems?: number;
  maxItems?: number;
  properties?: Record<string, Schema>;
  required?: string[];
  items?: Schema;
  additionalProperties?: Schema | boolean;
  allOf?: Schema[];
  anyOf?: Schema[];
  oneOf?: Schema[];
};

export type Content = Record<string, { schema?: Schema; example?: unknown }>;

export type Operation = {
  tags?: string[];
  summary?: string;
  description?: string;
  security?: Record<string, string[]>[];
  parameters?: {
    name: string;
    in: string;
    required?: boolean;
    description?: string;
    schema: Schema;
  }[];
  requestBody?: { content: Content };
  responses: Record<string, { description: string; content?: Content }>;
  "x-credential-in-path"?: boolean;
};

export type ApiDocument = {
  info: { description: string };
  tags: { name: string; description: string }[];
  components: { schemas: Record<string, Schema> };
  paths: Record<string, Record<string, Operation>>;
};

export type Endpoint = { method: string; path: string; name: string; operation: Operation };

export type Properties = Map<string, { schema: Schema; isRequired: boolean }>;

export const endpointsOf = ({ paths }: ApiDocument): Endpoint[] =>
  Object.entries(paths).flatMap(([path, operations]) =>
    Object.entries(operations).map(([lowerCaseMethod, operation]) => {
      const method = lowerCaseMethod.toUpperCase();
      return { method, path, name: `${method} ${path}`, operation };
    })
  );

const nullArm = ({ type }: Schema) => type === "null";

export const nameOf = ({ $ref = "" }: Schema): string => $ref.slice($ref.lastIndexOf("/") + 1);

export class Schemas {
  constructor(private readonly components: Record<string, Schema>) {}

  names(): string[] {
    return Object.keys(this.components);
  }

  named(name: string): Schema {
    const found = this.components[name];
    if (!found) throw new Error(`The spec has no schema called "${name}"`);
    return found;
  }

  resolve(schema: Schema): Schema {
    return schema.$ref ? this.named(nameOf(schema)) : schema;
  }

  withoutNull(schema: Schema): { schema: Schema; isNullable: boolean } {
    const arms = schema.anyOf ?? schema.oneOf;
    if (arms) {
      const values = arms.filter((arm) => !nullArm(arm));
      const isNullable = values.length < arms.length;
      if (values.length === 1) return { schema: values[0], isNullable };
      return { schema: { ...schema, anyOf: values, oneOf: undefined }, isNullable };
    }
    if (schema.allOf && schema.allOf.slice(1).every((arm) => !arm.$ref && !arm.properties)) {
      return this.withoutNull(schema.allOf[0]);
    }
    if (Array.isArray(schema.type)) {
      const [type] = schema.type.filter((name) => name !== "null");
      return { schema: { ...schema, type }, isNullable: schema.type.includes("null") };
    }
    const isNullable = schema.$ref ? this.withoutNull(this.resolve(schema)).isNullable : false;
    return { schema, isNullable };
  }

  valueOf(schema: Schema): Schema {
    const { schema: value } = this.withoutNull(schema);
    return value.$ref ? this.withoutNull(this.resolve(value)).schema : value;
  }

  hasFields(schema: Schema): boolean {
    const { properties, allOf } = this.valueOf(schema);
    return Boolean(properties ?? allOf);
  }

  ownProperties(schema: Schema): Properties {
    const { properties = {}, required = [] } = this.resolve(schema);
    return new Map(
      Object.entries(properties).map(([name, property]) => [
        name,
        { schema: property, isRequired: required.includes(name) },
      ])
    );
  }

  allProperties(schema: Schema): Properties {
    const inherited = (this.resolve(schema).allOf ?? []).flatMap((base) => [
      ...this.allProperties(base),
    ]);
    return new Map([...inherited, ...this.ownProperties(schema)]);
  }
}
