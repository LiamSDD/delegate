export interface OptionSpec {
  type: "string" | "boolean";
  short?: string;
  description: string;
}

export interface CommandInput {
  positionals: readonly string[];
  options: Readonly<Record<string, string | boolean | undefined>>;
}

export interface CommandSpec {
  summary: string;
  usage: string;
  options?: Readonly<Record<string, OptionSpec>>;
  run(input: CommandInput): string | Promise<string>;
}

export interface Program {
  name: string;
  version: string;
  description: string;
  commands: Readonly<Record<string, CommandSpec>>;
}

export class UsageError extends Error {
  override readonly name = "UsageError";
}

export function helpText(program: Program): string {
  const lines = [`${program.name} ${program.version}`, program.description, "", "Commands:"];
  for (const command of Object.values(program.commands)) {
    lines.push(`  ${command.usage.padEnd(32)} ${command.summary}`);
    for (const [option, spec] of Object.entries(command.options ?? {})) {
      const flag = spec.short === undefined ? `--${option}` : `-${spec.short}, --${option}`;
      lines.push(`      ${flag.padEnd(28)} ${spec.description}`);
    }
  }
  lines.push("", "Options:");
  lines.push(`  ${"-h, --help".padEnd(32)} Show this help`);
  lines.push(`  ${"-v, --version".padEnd(32)} Show the version`);
  return lines.join("\n");
}
