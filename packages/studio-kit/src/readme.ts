import { EXPORT_AI_CONFIG_PATH, type ProjectSpec } from "@delegate/studio";

import { pageFile } from "./render/context";
import { KIT_VERSION } from "./version";

function markdownText(value: string): string {
  return value
    .split("")
    .map((char) => (char.charCodeAt(0) < 0x20 || char.charCodeAt(0) === 0x7f ? " " : char))
    .join("")
    .replace(/[\\`*_{}[\]()#+\-.!|<>~&]/g, (char) => `\\${char}`)
    .trim();
}

export function readme(spec: ProjectSpec): string {
  const pages = spec.pages.map((page) => `- \`${pageFile(page)}\`: ${markdownText(page.title)}`);
  const hasForms = spec.pages.some((page) =>
    page.blocks.some((block) =>
      ["contact-form", "booking-form", "signup", "intake-form"].includes(block.type),
    ),
  );
  const hasCollections = spec.collections.length > 0;
  const hasSample =
    spec.collections.some((collection) => collection.sample === true) ||
    spec.pages.some((page) => page.blocks.some((block) => block.sample === true));
  const hasAi = spec.aiFeatures.length > 0 || spec.assistant.enabled;
  const lines = [
    `# ${markdownText(spec.name)}`,
    "",
    `A static site built with Delegate Studio (kit ${KIT_VERSION}). It has no dependencies and no build step: the files in this folder are the site.`,
    "",
    "## Open it",
    "",
    "Open `index.html` in a browser, or upload the folder to any static host (GitHub Pages, Netlify, Vercel, Cloudflare Pages, an S3 bucket).",
    "",
    "## Pages",
    "",
    ...pages,
    "",
    "## Files",
    "",
    "- `assets/kit.css`: the theme and layout.",
    "- `assets/kit.js`: the only script. It runs menus, questions, forms, tables and app views, and loads nothing from other sites.",
    "- `site.json`: the project description. Import it into Delegate Studio to keep editing.",
    "",
    "## How it behaves",
    "",
    ...(hasForms
      ? [
          "- Forms do not post to a server. When a form has an e-mail address, sending it opens the visitor's e-mail app with the message filled in.",
        ]
      : []),
    ...(hasCollections
      ? [
          "- Lists, boards and trackers keep their rows in the visitor's own browser (localStorage). Nothing is uploaded.",
        ]
      : []),
    ...(hasAi
      ? [
          `- AI features need \`${EXPORT_AI_CONFIG_PATH}\` with a publishable key from Delegate Studio. Without it they say that AI is not set up for this copy and make no request.`,
        ]
      : []),
    ...(hasSample
      ? [
          '- Blocks marked "Sample content" hold example text. Replace them with your own before you publish.',
        ]
      : []),
    "",
  ];
  return lines.join("\n");
}
