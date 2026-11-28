import { createPreviewTokens } from "../node";
import {
  type KnowledgeChunk,
  type PreviewTokens,
  type ProjectExporter,
  type ProjectKnowledge,
} from "../ports";
import { STACKBLITZ_RUN_URL, STACKBLITZ_TEMPLATE } from "../ship";
import { type Block } from "../spec";

function blockText(block: Block): string {
  return Object.values(block.slots)
    .flatMap((value) =>
      Array.isArray(value) ? value.flatMap((item) => Object.values(item)) : [value],
    )
    .filter((value): value is string => typeof value === "string" && value.trim() !== "")
    .join("\n");
}

export function createFakeKnowledge(): ProjectKnowledge {
  return {
    chunks(spec) {
      return spec.pages.flatMap((page) =>
        page.blocks
          .map((block): KnowledgeChunk => ({
            pageId: page.id,
            blockId: block.id,
            title: `${page.title}: ${block.type}`,
            text: blockText(block),
          }))
          .filter((chunk) => chunk.text !== ""),
      );
    },
  };
}

export function createFakeExporter(): ProjectExporter {
  return {
    zip(files, extra) {
      const listing = [...files, ...extra]
        .map(({ path, sha256, bytes }) => ({ path, sha256, bytes }))
        .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
      return new TextEncoder().encode(JSON.stringify(listing));
    },
    stackblitz(files, project) {
      const fields: Record<string, string> = {
        "project[title]": project.title,
        "project[description]": project.description,
        "project[template]": STACKBLITZ_TEMPLATE,
      };
      for (const file of files)
        if (file.encoding === "utf8") fields[`project[files][${file.path}]`] = file.content;
      return { action: STACKBLITZ_RUN_URL, fields };
    },
  };
}

const FAKE_PREVIEW_KEY_PARTS = ["studio", "testing", "preview", "tokens"];

export function createFakePreviewTokens(): PreviewTokens {
  return createPreviewTokens(FAKE_PREVIEW_KEY_PARTS.join("-"));
}
