import { ATTACHMENT_LIMITS } from "@delegate/studio";
import { sha256Hex } from "@delegate/studio/node";
import { describe, expect, it } from "vitest";

import { TINY_PNG, tinyDocx, tinyPdf, tinyPptx, tinyXlsx, tinyZip } from "./__fixtures__/build";
import { EXTRACT_COPY, extractAttachment, sniff, type Extraction } from "./extract";

const SEES = { available: true, hint: "unused" };
const BLIND = { available: false, hint: "Claude Haiku 5.5 can see images." };
const encode = (text: string) => new TextEncoder().encode(text);

async function read(name: string, bytes: Uint8Array, vision = SEES, declaredType = "") {
  const result = await extractAttachment({ name, bytes, declaredType }, vision);
  if (!result.ok) throw new Error(`refused: ${result.message}`);
  return result;
}

function textOf(result: Extract<Extraction, { ok: true }>): string {
  return result.text ?? "";
}

describe("extractAttachment", () => {
  it("reads the text of a PDF, page by page", async () => {
    const result = await read("menu.pdf", tinyPdf(["Cafe Lumen menu", "Flat white 3.50"]));
    expect(result.attachment).toMatchObject({ kind: "document", format: "PDF", status: "read" });
    expect(textOf(result)).toContain("Cafe Lumen menu");
    expect(textOf(result)).toContain("Flat white 3.50");
    expect(textOf(result)).toMatch(/^Page 1:/);
    expect(result.attachment.chars).toBe(textOf(result).length);
  });

  it("reads the paragraphs of a Word document", async () => {
    const result = await read("about.docx", tinyDocx(["Opening hours", "Mon to Fri &amp; 8am"]));
    expect(result.attachment).toMatchObject({ format: "Word", kind: "document", status: "read" });
    expect(textOf(result)).toBe("Opening hours\nMon to Fri & 8am");
  });

  it("turns each sheet of a workbook into CSV-like rows", async () => {
    const result = await read(
      "prices.xlsx",
      tinyXlsx([
        ["Item", "Price"],
        ["Espresso, double", 2.8],
        ["Cake", 4],
      ]),
    );
    expect(result.attachment).toMatchObject({
      format: "Excel",
      kind: "spreadsheet",
      status: "read",
    });
    expect(textOf(result)).toBe(
      'Sheet "Prices" (3 rows):\nItem,Price\n"Espresso, double",2.8\nCake,4',
    );
  });

  it("reads slide text in slide order", async () => {
    const result = await read("deck.pptx", tinyPptx(["Our story", "Book a table"]));
    expect(result.attachment).toMatchObject({ format: "PowerPoint", kind: "slides" });
    expect(textOf(result)).toBe("Slide 1:\nOur story\n\nSlide 2:\nBook a table");
  });

  it("lists a ZIP and reads its text entries only", async () => {
    const result = await read(
      "site.zip",
      tinyZip({
        "notes.txt": "Bring the dog-friendly terrace forward",
        "data/team.json": '{"chef":"Ana"}',
        "logo.bin": Uint8Array.from([0, 1, 2, 3]),
      }),
    );
    expect(result.attachment).toMatchObject({ format: "ZIP", kind: "archive", status: "read" });
    expect(textOf(result)).toContain("Archive with 3 entries");
    expect(textOf(result)).toContain("- logo.bin");
    expect(textOf(result)).toContain("--- notes.txt ---\nBring the dog-friendly terrace forward");
    expect(textOf(result)).toContain('--- data/team.json ---\n{"chef":"Ana"}');
    expect(textOf(result)).not.toContain("\u0001");
  });

  it("keeps a PNG as an image for a model that can see it, and says so when none can", async () => {
    const seen = await read("logo.png", TINY_PNG, SEES);
    expect(seen.attachment).toMatchObject({ kind: "image", format: "PNG", status: "image" });
    expect(seen.image?.mediaType).toBe("image/png");
    expect(seen.image?.bytes).toEqual(TINY_PNG);
    expect(seen.text).toBeUndefined();

    const blind = await read("logo.png", TINY_PNG, BLIND);
    expect(blind.attachment.status).toBe("image_unseen");
    expect(blind.attachment.note).toBe(BLIND.hint);
    expect(blind.image).toBeUndefined();
  });

  it("sniffs the type from the bytes, not the name", async () => {
    expect(sniff(TINY_PNG)).toBe("png");
    const renamed = await read("photo.txt", TINY_PNG);
    expect(renamed.attachment.format).toBe("PNG");
    const pdfNamedDoc = await read("notes.doc", tinyPdf(["Real PDF"]));
    expect(pdfNamedDoc.attachment.format).toBe("PDF");
  });

  it("strips HTML to text and keeps markdown as it is", async () => {
    const html = await read(
      "page.html",
      encode(
        "<html><head><style>p{}</style><script>alert(1)</script></head><body><h1>Lumen</h1><p>Coffe &amp; cake</p></body></html>",
      ),
    );
    expect(html.attachment.format).toBe("HTML");
    expect(textOf(html)).toBe("Lumen\n\nCoffe & cake");
    const markdown = await read("brief.md", encode("# Lumen\n\n- terrace"));
    expect(textOf(markdown)).toBe("# Lumen\n\n- terrace");
  });

  it("reads SVG as text and says why", async () => {
    const svg = await read(
      "mark.svg",
      encode('<svg xmlns="http://www.w3.org/2000/svg"><text>Lumen</text></svg>'),
    );
    expect(svg.attachment).toMatchObject({ kind: "image", format: "SVG", status: "read" });
    expect(svg.attachment.note).toBe(EXTRACT_COPY.svgAsText);
    expect(textOf(svg)).toContain("<text>Lumen</text>");
  });

  it("refuses programs whatever their name says", async () => {
    const exe = await extractAttachment(
      { name: "menu.pdf", bytes: Uint8Array.from([0x4d, 0x5a, 0x90, 0, 3]), declaredType: "" },
      SEES,
    );
    expect(exe).toEqual({ ok: false, refusal: "executable", message: EXTRACT_COPY.executable });
    const named = await extractAttachment(
      { name: "setup.msi", bytes: encode("not really"), declaredType: "" },
      SEES,
    );
    expect(named.ok).toBe(false);
  });

  it("caps the text kept per file and names every file by its hash", async () => {
    const big = encode("a".repeat(ATTACHMENT_LIMITS.fileChars + 500));
    const result = await read("long.txt", big);
    expect(result.attachment.chars).toBe(ATTACHMENT_LIMITS.fileChars);
    expect(result.attachment.truncated).toBe(true);
    expect(result.attachment.sha256).toBe(sha256Hex(big));
  });

  it("says what it could not open, with a reason", async () => {
    const broken = await read("broken.pdf", encode("%PDF-1.4\nnot a pdf at all"));
    expect(broken.attachment.status).toBe("unreadable");
    expect(broken.attachment.note).toMatch(/^Couldn't read: /);
    const media = await read("song.mp3", Uint8Array.from([0x49, 0x44, 0x33, 4, 0, 0, 0, 0]));
    expect(media.attachment.status).toBe("metadata");
  });
});
