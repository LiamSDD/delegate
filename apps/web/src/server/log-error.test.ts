import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { inspect } from "node:util";

import { ProviderHttpError } from "@delegate/runtime";
import { describe, expect, it } from "vitest";

import { loggableError } from "./log-error";

const SERVER = import.meta.dirname;
const leaked = ["sk-", "proj-abcdefghijklmnop"].join("");

function serverFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) return serverFiles(full);
    return entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts") ? [full] : [];
  });
}

function consoleArguments(source: string): string[][] {
  const calls: string[][] = [];
  for (const match of source.matchAll(/console\.(?:error|warn|log|info)\(/g)) {
    let depth = 1;
    let current = "";
    const args: string[] = [];
    let quote: string | undefined;
    for (let index = match.index + match[0].length; index < source.length; index += 1) {
      const char = source[index] ?? "";
      if (quote !== undefined) {
        current += char;
        if (char === quote && source[index - 1] !== "\\") quote = undefined;
        continue;
      }
      if (char === '"' || char === "'" || char === "`") quote = char;
      if (char === "(" || char === "[" || char === "{") depth += 1;
      if (char === ")" || char === "]" || char === "}") depth -= 1;
      if (depth === 0) break;
      if (depth === 1 && char === ",") {
        args.push(current.trim());
        current = "";
        continue;
      }
      current += char;
    }
    args.push(current.trim());
    calls.push(args.filter((arg) => arg !== ""));
  }
  return calls;
}

const WHOLE_ERROR = /^(?:error|err|failure|cause|caught|reason|e)$/;

describe("loggableError", () => {
  it("keeps the name and a redacted message, never the provider's body", () => {
    const error = new ProviderHttpError("openai", 401, `Incorrect API key provided: ${leaked}`);
    const logged = loggableError(error);
    expect(logged).toEqual({ name: "ProviderHttpError", message: "openai: HTTP 401" });
    expect(inspect(logged)).not.toContain(leaked);
  });

  it("redacts a key carried in the message itself", () => {
    const logged = loggableError(new Error(`request with Bearer ${leaked} failed`));
    expect(logged.name).toBe("Error");
    expect(logged.message).not.toContain(leaked);
    expect(logged.message).toContain("[redacted]");
  });

  it("logs nothing it cannot name", () => {
    expect(loggableError({ bodySnippet: leaked })).toEqual({ name: "unknown", message: "" });
  });
});

describe("server logs", () => {
  it("spots a whole error object handed to the console", () => {
    expect(consoleArguments('console.error("create run failed", error);')).toEqual([
      ['"create run failed"', "error"],
    ]);
    expect(
      consoleArguments('console.error("x", runId, error instanceof Error ? error.name : "")')[0],
    ).toEqual(['"x"', "runId", 'error instanceof Error ? error.name : ""']);
  });

  it("never hand a whole error object to the console", () => {
    const offenders = serverFiles(SERVER).flatMap((file) =>
      consoleArguments(readFileSync(file, "utf8"))
        .filter((args) => args.some((arg) => WHOLE_ERROR.test(arg)))
        .map((args) => `${path.relative(SERVER, file)}: console(${args.join(", ")})`),
    );
    expect(offenders).toEqual([]);
  });
});
