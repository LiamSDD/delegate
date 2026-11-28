import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";
import { z } from "zod";

import { buildOpenApiDocument } from "./openapi";
import { STABLE_OPERATION_IDS, toOpenApi30, toSwagger2 } from "./openapi-legacy";
import { OPERATION_IDS } from "./operations";

type Json = Record<string, unknown>;

const FixtureSchema = z.object({
  source: z.url(),
  fetchedAt: z.string(),
  schema: z.record(z.string(), z.unknown()),
});

function fixture(name: string): z.infer<typeof FixtureSchema> {
  return FixtureSchema.parse(
    JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8")),
  );
}

const OPENAPI_30 = fixture("openapi-3.0.schema.json");
const SWAGGER_20 = fixture("swagger-2.0.schema.json");
const DRAFT_04 = fixture("json-schema-draft-04.schema.json");

function isJson(value: unknown): value is Json {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function documentId(schema: Json): string {
  const id = schema.id;
  return typeof id === "string" ? id.replace(/#$/, "") : "";
}

const DOCUMENTS = new Map<string, Json>(
  [OPENAPI_30.schema, SWAGGER_20.schema, DRAFT_04.schema].map((schema) => [
    documentId(schema),
    schema,
  ]),
);

function resolveRef(ref: string, base: Json): { schema: Json; base: Json } {
  const [address = "", fragment = ""] = ref.split("#");
  const root = address === "" ? base : DOCUMENTS.get(address);
  if (root === undefined) throw new Error(`unknown schema document ${address}`);
  let current: unknown = root;
  for (const raw of fragment.split("/").filter((part) => part !== "")) {
    const part = decodeURIComponent(raw).replaceAll("~1", "/").replaceAll("~0", "~");
    current = isJson(current) ? current[part] : undefined;
  }
  if (!isJson(current)) throw new Error(`unresolved $ref ${ref}`);
  return { schema: current, base: root };
}

function jsonType(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}

function matchesType(value: unknown, type: string): boolean {
  if (type === "integer") return typeof value === "number" && Number.isInteger(value);
  return jsonType(value) === type;
}

function deepEqual(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function numberRuleErrors(schema: Json, value: number, at: string): string[] {
  const errors: string[] = [];
  const { minimum, maximum, exclusiveMinimum, exclusiveMaximum, multipleOf } = schema;
  if (
    typeof minimum === "number" &&
    (exclusiveMinimum === true ? value <= minimum : value < minimum)
  )
    errors.push(`${at}: below minimum`);
  if (
    typeof maximum === "number" &&
    (exclusiveMaximum === true ? value >= maximum : value > maximum)
  )
    errors.push(`${at}: above maximum`);
  if (typeof multipleOf === "number" && !Number.isInteger(value / multipleOf))
    errors.push(`${at}: not a multiple of ${multipleOf}`);
  return errors;
}

function stringRuleErrors(schema: Json, value: string, at: string): string[] {
  const errors: string[] = [];
  if (typeof schema.minLength === "number" && value.length < schema.minLength)
    errors.push(`${at}: too short`);
  if (typeof schema.maxLength === "number" && value.length > schema.maxLength)
    errors.push(`${at}: too long`);
  if (typeof schema.pattern === "string" && !new RegExp(schema.pattern, "u").test(value))
    errors.push(`${at}: does not match ${schema.pattern}`);
  return errors;
}

function arrayRuleErrors(schema: Json, value: unknown[], at: string, base: Json): string[] {
  const errors: string[] = [];
  if (typeof schema.minItems === "number" && value.length < schema.minItems)
    errors.push(`${at}: too few items`);
  if (typeof schema.maxItems === "number" && value.length > schema.maxItems)
    errors.push(`${at}: too many items`);
  if (
    schema.uniqueItems === true &&
    new Set(value.map((item) => JSON.stringify(item))).size !== value.length
  )
    errors.push(`${at}: items are not unique`);
  const { items, additionalItems } = schema;
  value.forEach((item, index) => {
    const itemAt = `${at}/${index}`;
    if (isJson(items)) errors.push(...validate(items, item, itemAt, base));
    if (Array.isArray(items)) {
      const positional: unknown = items[index];
      if (isJson(positional)) errors.push(...validate(positional, item, itemAt, base));
      else if (additionalItems === false) errors.push(`${itemAt}: no additional items allowed`);
      else if (isJson(additionalItems))
        errors.push(...validate(additionalItems, item, itemAt, base));
    }
  });
  return errors;
}

function objectRuleErrors(schema: Json, value: Json, at: string, base: Json): string[] {
  const errors: string[] = [];
  const keys = Object.keys(value);
  if (typeof schema.minProperties === "number" && keys.length < schema.minProperties)
    errors.push(`${at}: too few properties`);
  if (typeof schema.maxProperties === "number" && keys.length > schema.maxProperties)
    errors.push(`${at}: too many properties`);
  if (Array.isArray(schema.required))
    for (const name of schema.required)
      if (typeof name === "string" && !(name in value)) errors.push(`${at}: ${name} is required`);
  const properties = isJson(schema.properties) ? schema.properties : {};
  const patterns = isJson(schema.patternProperties) ? schema.patternProperties : {};
  for (const key of keys) {
    const keyAt = `${at}/${key}`;
    let matched = false;
    const declared = properties[key];
    if (isJson(declared)) {
      matched = true;
      errors.push(...validate(declared, value[key], keyAt, base));
    }
    for (const [pattern, patternSchema] of Object.entries(patterns))
      if (new RegExp(pattern, "u").test(key) && isJson(patternSchema)) {
        matched = true;
        errors.push(...validate(patternSchema, value[key], keyAt, base));
      }
    if (matched) continue;
    if (schema.additionalProperties === false) errors.push(`${keyAt}: not allowed`);
    else if (isJson(schema.additionalProperties))
      errors.push(...validate(schema.additionalProperties, value[key], keyAt, base));
  }
  return errors;
}

function validate(schema: Json, value: unknown, at: string, base: Json): string[] {
  if (typeof schema.$ref === "string") {
    const target = resolveRef(schema.$ref, base);
    return validate(target.schema, value, at, target.base);
  }
  const errors: string[] = [];
  const { type } = schema;
  const types = typeof type === "string" ? [type] : Array.isArray(type) ? type : [];
  if (
    types.length > 0 &&
    !types.some((candidate) => typeof candidate === "string" && matchesType(value, candidate))
  )
    return [`${at}: expected ${types.join(" or ")}, got ${jsonType(value)}`];
  if (Array.isArray(schema.enum) && !schema.enum.some((option) => deepEqual(option, value)))
    errors.push(`${at}: not one of the allowed values`);
  if (typeof value === "number") errors.push(...numberRuleErrors(schema, value, at));
  if (typeof value === "string") errors.push(...stringRuleErrors(schema, value, at));
  if (Array.isArray(value)) errors.push(...arrayRuleErrors(schema, value, at, base));
  if (isJson(value)) errors.push(...objectRuleErrors(schema, value, at, base));
  if (Array.isArray(schema.allOf))
    for (const part of schema.allOf)
      if (isJson(part)) errors.push(...validate(part, value, at, base));
  if (Array.isArray(schema.anyOf)) {
    const branches = schema.anyOf.filter(isJson);
    if (!branches.some((branch) => validate(branch, value, at, base).length === 0))
      errors.push(`${at}: matches none of anyOf`);
  }
  if (Array.isArray(schema.oneOf)) {
    const branches = schema.oneOf.filter(isJson);
    const passing = branches.filter((branch) => validate(branch, value, at, base).length === 0);
    if (passing.length !== 1) {
      const detail = branches.map((branch) =>
        validate(branch, value, at, base).slice(0, 2).join("; "),
      );
      errors.push(`${at}: matches ${passing.length} of oneOf (${detail.join(" | ")})`);
    }
  }
  if (isJson(schema.not) && validate(schema.not, value, at, base).length === 0)
    errors.push(`${at}: matches a schema it must not match`);
  return errors;
}

function validateAgainst(fixtureSchema: Json, document: unknown): string[] {
  return validate(fixtureSchema, JSON.parse(JSON.stringify(document)), "#", fixtureSchema);
}

function walk(value: unknown, visit: (node: Json, key: string) => void, key = ""): void {
  if (Array.isArray(value)) {
    for (const entry of value) walk(entry, visit, key);
    return;
  }
  if (!isJson(value)) return;
  visit(value, key);
  for (const [childKey, entry] of Object.entries(value)) walk(entry, visit, childKey);
}

function schemaNodes(document: unknown): Json[] {
  const nodes: Json[] = [];
  walk(document, (node) => {
    if ("type" in node || "$ref" in node || "anyOf" in node || "oneOf" in node || "enum" in node)
      nodes.push(node);
  });
  return nodes;
}

function operationIds(paths: unknown): string[] {
  const ids: string[] = [];
  if (!isJson(paths)) return ids;
  for (const methods of Object.values(paths))
    if (isJson(methods))
      for (const operation of Object.values(methods))
        if (isJson(operation) && typeof operation.operationId === "string")
          ids.push(operation.operationId);
  return ids.sort();
}

const document = buildOpenApiDocument();

describe("OpenAPI 3.0 and Swagger 2.0 documents", () => {
  it("vendors the official schemas with their source", () => {
    expect(OPENAPI_30.source).toBe("https://spec.openapis.org/oas/3.0/schema/2024-10-18");
    expect(SWAGGER_20.source).toBe("https://spec.openapis.org/oas/2.0/schema/2017-08-27");
    expect(documentId(OPENAPI_30.schema)).toBe(
      "https://spec.openapis.org/oas/3.0/schema/2024-10-18",
    );
    expect(validateAgainst(OPENAPI_30.schema, document).length).toBeGreaterThan(0);
    expect(validateAgainst(SWAGGER_20.schema, document).length).toBeGreaterThan(0);
    expect(
      validateAgainst(SWAGGER_20.schema, {
        ...toSwagger2(document),
        definitions: { Union: { anyOf: [{ type: "string" }, { type: "integer" }] } },
      }).length,
    ).toBeGreaterThan(0);
    expect(
      validateAgainst(OPENAPI_30.schema, {
        openapi: "3.0.3",
        info: { title: "t", version: "1" },
        paths: {},
        components: { schemas: { Nullable: { type: ["string", "null"] } } },
      }).length,
    ).toBeGreaterThan(0);
  });

  it("3.0 output has no type arrays and validates against the 3.0 schema", () => {
    const converted = toOpenApi30(document);
    expect(converted.openapi).toBe("3.0.3");
    for (const node of schemaNodes(converted)) {
      expect(Array.isArray(node.type), JSON.stringify(node).slice(0, 120)).toBe(false);
      expect(node.type).not.toBe("null");
      expect("const" in node).toBe(false);
      expect("examples" in node && !("in" in node)).toBe(false);
      expect(typeof node.exclusiveMinimum === "number").toBe(false);
      expect("propertyNames" in node).toBe(false);
    }
    expect(validateAgainst(OPENAPI_30.schema, converted)).toEqual([]);
  });

  it("marks nullable fields with nullable: true in 3.0 and x-nullable in 2.0", () => {
    const run30 = toOpenApi30(document).components.schemas.Run;
    const run20 = toSwagger2(document).definitions.Run;
    expect(run30?.properties).toMatchObject({ finishedAt: { type: "string", nullable: true } });
    expect(run20?.properties).toMatchObject({ finishedAt: { type: "string", "x-nullable": true } });
  });

  it('swagger 2.0 output has swagger "2.0", basePath /api/v1 and the bearer security definition', () => {
    const swagger = toSwagger2(document, { host: "delegate.example" });
    expect(swagger.swagger).toBe("2.0");
    expect(swagger.host).toBe("delegate.example");
    expect(swagger.basePath).toBe("/api/v1");
    expect(swagger.schemes).toEqual(["https"]);
    expect(swagger.securityDefinitions.bearer).toMatchObject({
      type: "apiKey",
      in: "header",
      name: "Authorization",
    });
    const createRun = swagger.paths["/runs"]?.post;
    expect(createRun?.parameters).toContainEqual(
      expect.objectContaining({ in: "body", name: "body", required: true }),
    );
    expect(createRun?.security).toEqual([{ bearer: [] }]);
    expect(JSON.stringify(swagger)).not.toContain("#/components/");
    expect(validateAgainst(SWAGGER_20.schema, swagger)).toEqual([]);
    expect(validateAgainst(SWAGGER_20.schema, toSwagger2(document))).toEqual([]);
  });

  it("operationIds are identical across 3.1, 3.0 and 2.0 and equal STABLE_OPERATION_IDS", () => {
    const stable = [...STABLE_OPERATION_IDS].sort();
    expect(Object.isFrozen(STABLE_OPERATION_IDS)).toBe(true);
    expect([...OPERATION_IDS].sort()).toEqual(stable);
    expect(operationIds(document.paths)).toEqual(stable);
    expect(operationIds(toOpenApi30(document).paths)).toEqual(stable);
    expect(operationIds(toSwagger2(document).paths)).toEqual(stable);
  });
});
