export type YamlValue =
  string | number | boolean | null | readonly YamlValue[] | { readonly [key: string]: YamlValue };

const PLAIN_KEY = /^[A-Za-z_][A-Za-z0-9_-]*$/;

function yamlKey(key: string): string {
  return PLAIN_KEY.test(key) ? key : JSON.stringify(key);
}

function isList(value: YamlValue): value is readonly YamlValue[] {
  return Array.isArray(value);
}

function isMap(value: YamlValue): value is Readonly<Record<string, YamlValue>> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function inline(value: YamlValue): string | null {
  if (value === null) return "null";
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("YAML numbers must be finite.");
    return String(value);
  }
  if (typeof value === "boolean") return value ? "true" : "false";
  if (isList(value) && value.length === 0) return "[]";
  if (isMap(value) && Object.keys(value).length === 0) return "{}";
  return null;
}

function mapLines(map: Readonly<Record<string, YamlValue>>, indent: number): string[] {
  const pad = " ".repeat(indent);
  const lines: string[] = [];
  for (const [key, value] of Object.entries(map)) {
    const scalar = inline(value);
    if (scalar !== null) lines.push(`${pad}${yamlKey(key)}: ${scalar}`);
    else {
      lines.push(`${pad}${yamlKey(key)}:`);
      lines.push(...blockLines(value, indent + 2));
    }
  }
  return lines;
}

function listLines(list: readonly YamlValue[], indent: number): string[] {
  const pad = " ".repeat(indent);
  const lines: string[] = [];
  for (const item of list) {
    const scalar = inline(item);
    if (scalar !== null) {
      lines.push(`${pad}- ${scalar}`);
      continue;
    }
    if (isList(item)) throw new Error("Nested YAML lists are not supported.");
    const [first, ...rest] = mapLines(item as Readonly<Record<string, YamlValue>>, indent + 2);
    if (first !== undefined) lines.push(`${pad}- ${first.slice(indent + 2)}`);
    lines.push(...rest);
  }
  return lines;
}

function blockLines(value: YamlValue, indent: number): string[] {
  if (isList(value)) return listLines(value, indent);
  if (isMap(value)) return mapLines(value, indent);
  throw new Error("Only lists and maps form YAML blocks.");
}

export function toYaml(value: Readonly<Record<string, YamlValue>>): string {
  return `${mapLines(value, 0).join("\n")}\n`;
}
