import { UsageError, type Program } from "../command.js";
import { countWords, greet } from "./text.js";

export const program: Program = {
  name: "tool",
  version: "1.0.0",
  description: "A small command line tool.",
  commands: {
    greet: {
      summary: "Greet someone by name",
      usage: "greet <name> [--shout]",
      options: { shout: { type: "boolean", short: "s", description: "Print in capitals" } },
      run: ({ positionals, options }) => {
        const name = positionals[0];
        if (name === undefined) throw new UsageError("greet needs a name");
        return greet(name, options.shout === true);
      },
    },
    count: {
      summary: "Count the words in the given text",
      usage: "count <text...>",
      run: ({ positionals }) => String(countWords(positionals.join(" "))),
    },
  },
};
