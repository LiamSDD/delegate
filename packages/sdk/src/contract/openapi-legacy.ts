import type { OpenApiDocument } from "./openapi";
import { API_BASE_PATH } from "./schemas";

export const OPENAPI_30_VERSION = "3.0.3" as const;
export const SWAGGER_VERSION = "2.0" as const;

export const STABLE_OPERATION_IDS: readonly string[] = Object.freeze([
  "createRun",
  "listRuns",
  "getRun",
  "cancelRun",
  "listRunEvents",
  "approvePlan",
  "rejectPlan",
  "listArtifacts",
  "getArtifact",
  "listAssistants",
  "chatWithAssistant",
  "listModelCredentials",
  "createModelCredential",
  "testModelCredential",
  "deleteModelCredential",
  "setModelSettings",
  "createStudioProject",
  "getStudioProject",
  "changeStudioProject",
  "listStudioVersions",
  "listStudioFiles",
  "createEmbed",
  "listEmbeds",
  "getEmbed",
  "updateEmbedOrigins",
  "revokeEmbed",
  "activateEmbed",
  "listAgents",
  "createAgent",
  "getAgent",
  "updateAgent",
  "archiveAgent",
  "runAgent",
  "chatWithAgent",
  "subscribeHook",
  "unsubscribeHook",
  "getOpenApi",
  "getOpenApi30",
  "getSwagger2",
]);

type Json = Record<string, unknown>;

export interface OpenApi30Document {
  openapi: typeof OPENAPI_30_VERSION;
  info: Json;
  servers: Json[];
  tags: Json[];
  security: Json[];
  paths: Record<string, Record<string, Json>>;
  components: {
    securitySchemes: Json;
    parameters: Record<string, Json>;
    headers: Record<string, Json>;
    schemas: Record<string, Json>;
  };
  "x-webhooks": Record<string, Record<string, Json>>;
}

export interface Swagger2Document {
  swagger: typeof SWAGGER_VERSION;
  info: Json;
  host?: string;
  basePath: string;
  schemes: string[];
  consumes: string[];
  produces: string[];
  tags: Json[];
  security: Json[];
  securityDefinitions: Record<string, Json>;
  parameters: Record<string, Json>;
  paths: Record<string, Record<string, Json>>;
  definitions: Record<string, Json>;
}

function isJson(value: unknown): value is Json {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function listOf(value: unknown): unknown[] {
  return Array.isArray(value) ? (value as unknown[]) : [];
}

function mapValues<T, U>(record: Record<string, T>, map: (value: T) => U): Record<string, U> {
  return Object.fromEntries(Object.entries(record).map(([key, value]) => [key, map(value)]));
}

function jsonRecord(value: unknown): Record<string, Json> {
  if (!isJson(value)) return {};
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, entry]) => (isJson(entry) ? [[key, entry]] : [])),
  );
}

const SHARED_SCHEMA_KEYS = [
  "title",
  "description",
  "format",
  "default",
  "multipleOf",
  "maximum",
  "minimum",
  "maxLength",
  "minLength",
  "pattern",
  "maxItems",
  "minItems",
  "uniqueItems",
  "maxProperties",
  "minProperties",
  "enum",
  "readOnly",
] as const;

interface Dialect {
  ref: (ref: string) => string;
  nullable: (schema: Json) => Json;
  union: (keyword: "anyOf" | "oneOf", branches: Json[]) => Json;
}

const COMPONENT_REF = "#/components/schemas/";

function nullBranch(schema: unknown): boolean {
  return isJson(schema) && schema.type === "null" && Object.keys(schema).length === 1;
}

function typeOf(types: unknown): string | undefined {
  if (typeof types === "string") return types === "null" ? undefined : types;
  if (!Array.isArray(types)) return undefined;
  const concrete = types.filter(
    (type): type is string => typeof type === "string" && type !== "null",
  );
  return concrete.length === 1 ? concrete[0] : undefined;
}

function convertSchema(input: unknown, dialect: Dialect): Json {
  if (!isJson(input)) return {};
  if (typeof input.$ref === "string") {
    const ref = dialect.ref(input.$ref);
    return typeof input.description === "string"
      ? { $ref: ref, description: input.description }
      : { $ref: ref };
  }
  for (const keyword of ["anyOf", "oneOf"] as const) {
    const branches = input[keyword];
    if (!Array.isArray(branches)) continue;
    const rest = Object.fromEntries(Object.entries(input).filter(([key]) => key !== keyword));
    const concrete = branches.filter((branch) => !nullBranch(branch));
    const nullable = concrete.length !== branches.length;
    const merged =
      concrete.length === 1
        ? { ...convertSchema(concrete[0], dialect), ...convertSchema(rest, dialect) }
        : {
            ...convertSchema(rest, dialect),
            ...dialect.union(
              keyword,
              concrete.map((branch) => convertSchema(branch, dialect)),
            ),
          };
    return nullable ? dialect.nullable(merged) : merged;
  }
  const output: Json = {};
  for (const key of SHARED_SCHEMA_KEYS) if (input[key] !== undefined) output[key] = input[key];
  if (input.const !== undefined && output.enum === undefined) output.enum = [input.const];
  if (Array.isArray(input.examples) && input.examples.length > 0)
    output.example = input.examples[0];
  if (typeof input.exclusiveMinimum === "number") {
    output.minimum = Math.max(input.exclusiveMinimum, Number(output.minimum ?? -Infinity));
    output.exclusiveMinimum = true;
  }
  if (typeof input.exclusiveMaximum === "number") {
    output.maximum = Math.min(input.exclusiveMaximum, Number(output.maximum ?? Infinity));
    output.exclusiveMaximum = true;
  }
  const type = typeOf(input.type);
  if (type !== undefined) output.type = type;
  if (Array.isArray(input.required) && input.required.length > 0) output.required = input.required;
  if (isJson(input.properties))
    output.properties = mapValues(input.properties, (value) => convertSchema(value, dialect));
  if (isJson(input.items)) output.items = convertSchema(input.items, dialect);
  if (typeof input.additionalProperties === "boolean")
    output.additionalProperties = input.additionalProperties;
  if (isJson(input.additionalProperties))
    output.additionalProperties = convertSchema(input.additionalProperties, dialect);
  if (Array.isArray(input.allOf))
    output.allOf = input.allOf.map((part) => convertSchema(part, dialect));
  const nullable = Array.isArray(input.type) && input.type.includes("null");
  return nullable ? dialect.nullable(output) : output;
}

const OPENAPI_30_DIALECT: Dialect = {
  ref: (ref) => ref,
  nullable: (schema) =>
    typeof schema.$ref === "string"
      ? { allOf: [{ $ref: schema.$ref }], nullable: true }
      : { ...schema, nullable: true },
  union: (keyword, branches) => ({ [keyword]: branches }),
};

function sharedType(branches: Json[]): string | undefined {
  const types = new Set(branches.map((branch) => branch.type));
  const [only] = [...types];
  return types.size === 1 && typeof only === "string" ? only : undefined;
}

const SWAGGER_2_DIALECT: Dialect = {
  ref: (ref) =>
    ref.startsWith(COMPONENT_REF) ? `#/definitions/${ref.slice(COMPONENT_REF.length)}` : ref,
  nullable: (schema) =>
    typeof schema.$ref === "string"
      ? { allOf: [{ $ref: schema.$ref }], "x-nullable": true }
      : { ...schema, "x-nullable": true },
  union: (keyword, branches) => {
    const type = sharedType(branches);
    const enumOnly = branches.every(
      (branch) =>
        Array.isArray(branch.enum) &&
        Object.keys(branch).every(
          (key) => key === "enum" || key === "type" || key === "description",
        ),
    );
    if (enumOnly && type !== undefined)
      return {
        type,
        enum: branches.flatMap((branch) => listOf(branch.enum)),
      };
    return { ...(type === undefined ? {} : { type }), [`x-${keyword}`]: branches };
  },
};

function info30(info: Json): Json {
  const license =
    isJson(info.license) && typeof info.license.name === "string"
      ? { license: { name: info.license.name } }
      : {};
  return {
    title: info.title,
    version: info.version,
    ...(typeof info.description === "string" ? { description: info.description } : {}),
    ...license,
  };
}

function withSchema(entry: Json, dialect: Dialect): Json {
  return isJson(entry.schema) ? { ...entry, schema: convertSchema(entry.schema, dialect) } : entry;
}

function content30(content: unknown): Json | undefined {
  if (!isJson(content)) return undefined;
  return mapValues(jsonRecord(content), (media) => withSchema(media, OPENAPI_30_DIALECT));
}

function operation30(operation: Json): Json {
  const converted: Json = { ...operation };
  if (Array.isArray(operation.parameters))
    converted.parameters = operation.parameters.map((parameter: unknown) =>
      isJson(parameter) ? withSchema(parameter, OPENAPI_30_DIALECT) : parameter,
    );
  if (isJson(operation.requestBody)) {
    const content = content30(operation.requestBody.content);
    converted.requestBody = {
      ...operation.requestBody,
      ...(content === undefined ? {} : { content }),
    };
  }
  converted.responses = mapValues(jsonRecord(operation.responses), (response) => {
    const content = content30(response.content);
    return { ...response, ...(content === undefined ? {} : { content }) };
  });
  return converted;
}

export function toOpenApi30(document: OpenApiDocument): OpenApi30Document {
  const { components } = document;
  return {
    openapi: OPENAPI_30_VERSION,
    info: info30(document.info),
    servers: document.servers,
    tags: document.tags,
    security: document.security,
    paths: mapValues(document.paths, (methods) => mapValues(methods, operation30)),
    components: {
      securitySchemes: components.securitySchemes,
      parameters: mapValues(jsonRecord(components.parameters), (entry) =>
        withSchema(entry, OPENAPI_30_DIALECT),
      ),
      headers: mapValues(jsonRecord(components.headers), (entry) =>
        withSchema(entry, OPENAPI_30_DIALECT),
      ),
      schemas: mapValues(components.schemas, (schema) => convertSchema(schema, OPENAPI_30_DIALECT)),
    },
    "x-webhooks": mapValues(document.webhooks, (methods) => mapValues(methods, operation30)),
  };
}

const SIMPLE_KEYS = [
  "type",
  "format",
  "description",
  "default",
  "enum",
  "maximum",
  "exclusiveMaximum",
  "minimum",
  "exclusiveMinimum",
  "maxLength",
  "minLength",
  "pattern",
  "maxItems",
  "minItems",
  "uniqueItems",
  "multipleOf",
] as const;

function simpleSchema(schema: unknown, description: unknown): Json {
  const converted = convertSchema(schema, SWAGGER_2_DIALECT);
  const simple: Json = {};
  for (const key of SIMPLE_KEYS) if (converted[key] !== undefined) simple[key] = converted[key];
  if (typeof simple.type !== "string" || simple.type === "object") simple.type = "string";
  if (simple.type === "array") simple.items = { type: "string" };
  if (typeof description === "string") simple.description = description;
  return simple;
}

const SECURITY_SCHEME_RENAMES: Record<string, string> = { bearerAuth: "bearer" };

function security2(security: unknown): Json[] {
  if (!Array.isArray(security)) return [];
  return security
    .filter(isJson)
    .map((requirement) =>
      Object.fromEntries(
        Object.entries(requirement).map(([name, scopes]) => [
          SECURITY_SCHEME_RENAMES[name] ?? name,
          scopes,
        ]),
      ),
    );
}

const PARAMETER_REF = "#/components/parameters/";
const HEADER_REF = "#/components/headers/";

function parameter2(parameter: unknown): Json {
  if (!isJson(parameter)) return {};
  if (typeof parameter.$ref === "string")
    return { $ref: parameter.$ref.replace(PARAMETER_REF, "#/parameters/") };
  return {
    name: parameter.name,
    in: parameter.in,
    required: parameter.in === "path" ? true : parameter.required === true,
    ...simpleSchema(parameter.schema, parameter.description),
  };
}

function headers2(headers: unknown, document: OpenApiDocument): Json | undefined {
  if (!isJson(headers)) return undefined;
  const named = jsonRecord(document.components.headers);
  return mapValues(jsonRecord(headers), (header) => {
    const resolved =
      typeof header.$ref === "string" ? (named[header.$ref.replace(HEADER_REF, "")] ?? {}) : header;
    return simpleSchema(resolved.schema, resolved.description);
  });
}

function jsonSchemaOf(content: unknown): unknown {
  if (!isJson(content)) return undefined;
  const media = content["application/json"];
  return isJson(media) ? media.schema : undefined;
}

function operation2(operation: Json, document: OpenApiDocument): Json {
  const body = isJson(operation.requestBody) ? operation.requestBody : undefined;
  const bodySchema = jsonSchemaOf(body?.content);
  const parameters = [
    ...(Array.isArray(operation.parameters) ? operation.parameters.map(parameter2) : []),
    ...(bodySchema === undefined
      ? []
      : [
          {
            in: "body",
            name: "body",
            required: body?.required === true,
            schema: convertSchema(bodySchema, SWAGGER_2_DIALECT),
          },
        ]),
  ];
  const responseEntries = jsonRecord(operation.responses);
  const streams = Object.values(responseEntries).some(
    (response) => isJson(response.content) && "text/event-stream" in response.content,
  );
  const responses = mapValues(responseEntries, (response) => {
    const schema = jsonSchemaOf(response.content);
    const headers = headers2(response.headers, document);
    return {
      description: typeof response.description === "string" ? response.description : "",
      ...(schema === undefined ? {} : { schema: convertSchema(schema, SWAGGER_2_DIALECT) }),
      ...(headers === undefined ? {} : { headers }),
    };
  });
  return {
    operationId: operation.operationId,
    tags: operation.tags,
    summary: operation.summary,
    description: operation.description,
    security: security2(operation.security),
    ...(streams ? { produces: ["application/json", "text/event-stream"] } : {}),
    parameters,
    responses,
  };
}

function hostOf(document: OpenApiDocument): string | undefined {
  const url = document.servers[0]?.url;
  return typeof url === "string" && URL.canParse(url) ? new URL(url).host : undefined;
}

export function toSwagger2(
  document: OpenApiDocument,
  options: { host?: string } = {},
): Swagger2Document {
  const host = options.host ?? hostOf(document);
  return {
    swagger: SWAGGER_VERSION,
    info: info30(document.info),
    ...(host === undefined ? {} : { host }),
    basePath: API_BASE_PATH,
    schemes: ["https"],
    consumes: ["application/json"],
    produces: ["application/json"],
    tags: document.tags,
    security: security2(document.security),
    securityDefinitions: {
      bearer: {
        type: "apiKey",
        in: "header",
        name: "Authorization",
        description: "A workspace API token, sent as `Bearer dlg_…`.",
      },
    },
    parameters: mapValues(jsonRecord(document.components.parameters), parameter2),
    paths: mapValues(document.paths, (methods) =>
      mapValues(methods, (operation) => operation2(operation, document)),
    ),
    definitions: mapValues(document.components.schemas, (schema) =>
      convertSchema(schema, SWAGGER_2_DIALECT),
    ),
  };
}
