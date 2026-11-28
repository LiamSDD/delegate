#!/usr/bin/env node
import { parseArgs } from "node:util";

import { helpText, UsageError, type CommandSpec } from "./command.js";
import { program } from "./src/commands.js";

function parseOptions(command: CommandSpec) {
  const options: Record<string, { type: "string" | "boolean"; short?: string }> = {};
  for (const [name, spec] of Object.entries(command.options ?? {}))
    options[name] =
      spec.short === undefined ? { type: spec.type } : { type: spec.type, short: spec.short };
  return options;
}

async function main(argv: readonly string[]): Promise<number> {
  const [name, ...rest] = argv;
  if (name === undefined || name === "--help" || name === "-h" || name === "help") {
    console.log(helpText(program));
    return 0;
  }
  if (name === "--version" || name === "-v") {
    console.log(program.version);
    return 0;
  }
  const command = program.commands[name];
  if (command === undefined) {
    console.error(`Unknown command: ${name}\n\n${helpText(program)}`);
    return 2;
  }
  if (rest.includes("--help") || rest.includes("-h")) {
    console.log(`${command.usage}\n\n${command.summary}`);
    return 0;
  }
  try {
    const parsed = parseArgs({
      args: [...rest],
      options: parseOptions(command),
      allowPositionals: true,
      strict: true,
    });
    const output = await command.run({
      positionals: parsed.positionals,
      options: parsed.values as Record<string, string | boolean | undefined>,
    });
    if (output !== "") console.log(output);
    return 0;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(message);
    return error instanceof UsageError || (error instanceof TypeError && "code" in error) ? 2 : 1;
  }
}

process.exitCode = await main(process.argv.slice(2));
