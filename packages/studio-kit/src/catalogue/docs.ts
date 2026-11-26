import { ALL, block, slot } from "./define";

export const CODE_LANGUAGES = [
  "shell",
  "http",
  "json",
  "javascript",
  "typescript",
  "python",
  "text",
];
export const HTTP_METHODS = ["get", "post", "put", "patch", "delete"];
export const PARAM_TYPES = ["string", "integer", "number", "boolean", "object", "array"];

const DOCS_ARCHETYPES = ["docs", "landing", "portfolio", "business"] as const;

export const docSection = block({
  type: "doc-section",
  family: "docs",
  title: "Documentation section",
  description:
    "A heading, explanatory text and optional key points. A blank line starts a new paragraph.",
  variants: ["plain", "numbered"],
  slots: [
    slot.text("heading", "Heading", 90),
    slot.longtext("body", "Text", 2_000),
    slot.list("points", "Key points", [0, 8], [slot.text("text", "Point", 160)], {
      required: false,
    }),
  ],
  satisfies: ["docs"],
  archetypes: ALL,
  interactive: false,
  mayBeSample: false,
});

export const codeSample = block({
  type: "code-sample",
  family: "docs",
  title: "Code sample",
  description:
    "Example code shown as text, never run. Examples the owner did not write are sample content.",
  variants: ["block", "terminal"],
  slots: [
    slot.text("heading", "Heading", 80, { required: false }),
    slot.choice("language", "Language", CODE_LANGUAGES, { by: "code", fallback: "shell" }),
    slot.longtext("code", "Code", 2_000),
    slot.longtext("caption", "Caption", 240, { required: false }),
  ],
  satisfies: ["docs"],
  archetypes: [...DOCS_ARCHETYPES],
  interactive: true,
  mayBeSample: true,
});

export const endpoint = block({
  type: "endpoint",
  family: "docs",
  title: "API endpoint",
  description:
    "One HTTP endpoint: method, path, what it does, its parameters and an example response.",
  variants: ["card", "compact"],
  slots: [
    slot.choice("method", "Method", HTTP_METHODS),
    slot.text("path", "Path", 120),
    slot.longtext("summary", "What it does", 320),
    slot.list(
      "params",
      "Parameters",
      [0, 10],
      [
        slot.text("name", "Name", 40),
        slot.choice("type", "Type", PARAM_TYPES),
        slot.boolean("required", "Required", { by: "model" }),
        slot.text("description", "Description", 160, { required: false }),
      ],
      { required: false },
    ),
    slot.longtext("response", "Example response", 1_200, { required: false }),
  ],
  satisfies: ["docs"],
  archetypes: [...DOCS_ARCHETYPES],
  interactive: false,
  mayBeSample: true,
});

export const callout = block({
  type: "callout",
  family: "docs",
  title: "Callout",
  description: "A note, tip or warning set apart from the text around it.",
  variants: ["note", "tip", "warning"],
  slots: [slot.text("title", "Title", 60, { required: false }), slot.longtext("body", "Text", 480)],
  satisfies: [],
  archetypes: ALL,
  interactive: false,
  mayBeSample: false,
});

export const DOCS_BLOCKS = [docSection, codeSample, endpoint, callout];
