export const TEMPLATE_PATTERN =
  /\{\{\s*([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z0-9_-]+|\[\d{1,4}\])*)\s*\}\}/g;
const WHOLE_TEMPLATE =
  /^\s*\{\{\s*([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z0-9_-]+|\[\d{1,4}\])*)\s*\}\}\s*$/;
const SEGMENT = /[A-Za-z0-9_-]+|\[\d{1,4}\]/g;
const FORBIDDEN_KEYS = new Set(["__proto__", "prototype", "constructor"]);

export type FlowScope = Readonly<Record<string, unknown>>;

export function pathSegments(path: string): string[] {
  return (path.match(SEGMENT) ?? []).map((segment) =>
    segment.startsWith("[") ? segment.slice(1, -1) : segment,
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function resolvePath(scope: FlowScope, path: string): unknown {
  let current: unknown = scope;
  for (const segment of pathSegments(path)) {
    if (FORBIDDEN_KEYS.has(segment)) return undefined;
    if (Array.isArray(current)) {
      if (segment === "length") {
        current = current.length;
        continue;
      }
      const index = Number(segment);
      if (!Number.isInteger(index)) return undefined;
      current = current[index];
      continue;
    }
    if (!isRecord(current) || !Object.hasOwn(current, segment)) return undefined;
    current = current[segment];
  }
  return current;
}

export function stringifyValue(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value);
}

export function renderTemplate(template: string, scope: FlowScope): string {
  return template.replace(TEMPLATE_PATTERN, (_match, path: string) =>
    stringifyValue(resolvePath(scope, path)),
  );
}

export function renderValue(template: string, scope: FlowScope): unknown {
  const whole = WHOLE_TEMPLATE.exec(template);
  if (whole?.[1] !== undefined) return resolvePath(scope, whole[1]);
  return renderTemplate(template, scope);
}

export function templateRoots(template: string): string[] {
  const roots = new Set<string>();
  for (const match of template.matchAll(TEMPLATE_PATTERN)) {
    const path = match[1];
    if (path !== undefined) roots.add(pathSegments(path).slice(0, 2).join("."));
  }
  return [...roots];
}

function renderJsonValue(value: unknown, scope: FlowScope): unknown {
  if (typeof value === "string") return renderValue(value, scope) ?? null;
  if (Array.isArray(value)) return value.map((item) => renderJsonValue(item, scope));
  if (typeof value === "object" && value !== null)
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, renderJsonValue(entry, scope)]),
    );
  return value;
}

export function renderBody(template: string, scope: FlowScope): string {
  const trimmed = template.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      return JSON.stringify(renderJsonValue(JSON.parse(trimmed) as unknown, scope));
    } catch {
      return renderTemplate(template, scope);
    }
  }
  return renderTemplate(template, scope);
}
