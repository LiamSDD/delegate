import { describe, expect, it } from "vitest";

import { helpText, UsageError } from "../command.js";
import { program } from "../src/commands.js";
import { countWords, greet } from "../src/text.js";

describe("commands", () => {
  it("greets by name and shouts on request", async () => {
    const command = program.commands.greet;
    expect(await command?.run({ positionals: ["Ada"], options: {} })).toBe("Hello, Ada!");
    expect(await command?.run({ positionals: ["Ada"], options: { shout: true } })).toBe(
      "HELLO, ADA!",
    );
  });

  it("refuses greet without a name as a usage error", () => {
    expect(() => program.commands.greet?.run({ positionals: [], options: {} })).toThrow(UsageError);
  });

  it("counts words and lists every command in the help", () => {
    expect(countWords("  one two\tthree ")).toBe(3);
    expect(greet(" ", false)).toBe("Hello, world!");
    const help = helpText(program);
    for (const name of Object.keys(program.commands)) expect(help).toContain(name);
  });
});
