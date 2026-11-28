import { ALL, block, slot } from "./define";

export const aiTool = block({
  type: "ai-tool",
  family: "ai",
  title: "AI tool",
  description:
    "One AI feature of the project, such as summarising or drafting, answered through Delegate's gateway.",
  variants: ["panel", "inline"],
  slots: [
    slot.text("heading", "Heading", 70),
    slot.longtext("intro", "Introduction", 260, { required: false }),
    slot.feature(),
    slot.text("inputLabel", "Input label", 60, { fallback: "Your text" }),
    slot.text("buttonLabel", "Button label", 32, { fallback: "Run" }),
  ],
  satisfies: ["ai-feature"],
  archetypes: ALL,
  interactive: true,
  mayBeSample: false,
});

export const assistant = block({
  type: "assistant",
  family: "ai",
  title: "Assistant",
  description:
    "Visitors ask a question and get an answer from this site's own content, with the page it came from.",
  variants: ["panel", "inline"],
  slots: [
    slot.text("heading", "Heading", 70, { fallback: "Ask about this site" }),
    slot.longtext("intro", "Introduction", 260, { required: false }),
    slot.text("inputLabel", "Question label", 60, { required: false, fallback: "Your question" }),
    slot.text("buttonLabel", "Button label", 32, { required: false, fallback: "Ask" }),
  ],
  satisfies: ["assistant"],
  archetypes: ALL,
  interactive: true,
  mayBeSample: false,
  maxPerPage: 1,
});

export const AI_BLOCKS = [aiTool, assistant];
