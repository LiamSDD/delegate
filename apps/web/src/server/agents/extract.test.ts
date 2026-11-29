import { describe, expect, it } from "vitest";

import { extractFileText } from "./extract";

function minimalPdf(text: string): Uint8Array {
  const stream = `BT /F1 18 Tf 72 720 Td (${text}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${String(stream.length)} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let body = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((object, index) => {
    offsets.push(body.length);
    body += `${String(index + 1)} 0 obj\n${object}\nendobj\n`;
  });
  const xref = body.length;
  body += `xref\n0 ${String(objects.length + 1)}\n0000000000 65535 f \n`;
  for (const offset of offsets) body += `${String(offset).padStart(10, "0")} 00000 n \n`;
  body += `trailer\n<< /Size ${String(objects.length + 1)} /Root 1 0 R >>\nstartxref\n${String(xref)}\n%%EOF\n`;
  return new TextEncoder().encode(body);
}

describe("extractFileText", () => {
  it("reads text, Markdown and HTML files", async () => {
    const markdown = await extractFileText({
      name: "notes.md",
      type: "text/markdown",
      bytes: new TextEncoder().encode("# Hours\r\n\r\n\r\n\r\nOpen at 7."),
    });
    expect(markdown).toEqual({
      ok: true,
      text: "# Hours\n\nOpen at 7.",
      mediaType: "text/markdown",
      truncated: false,
    });
    const html = await extractFileText({
      name: "page.html",
      type: "text/html",
      bytes: new TextEncoder().encode(
        "<html><body><main><h1>Prices</h1><p>Rye costs 3.80 EUR.</p></main><script>alert(1)</script></body></html>",
      ),
    });
    expect(html.ok && html.text).toContain("Rye costs 3.80 EUR.");
    expect(html.ok && html.text).not.toContain("alert");
  });

  it("reads a PDF", async () => {
    const pdf = await extractFileText({
      name: "menu.pdf",
      type: "application/pdf",
      bytes: minimalPdf("Sourdough costs 4.20 EUR"),
    });
    expect(pdf.ok && pdf.text).toContain("Sourdough costs 4.20 EUR");
  });

  it("explains files it cannot read", async () => {
    expect(
      await extractFileText({ name: "x.bin", type: "", bytes: new Uint8Array([0xff, 0xfe, 0x00]) }),
    ).toMatchObject({ ok: false });
    const old = await extractFileText({ name: "old.doc", type: "", bytes: new Uint8Array([1]) });
    expect(old.ok).toBe(false);
    expect(old.ok ? "" : old.reason).toContain(".docx");
    expect(
      await extractFileText({ name: "broken.docx", type: "", bytes: new Uint8Array([1, 2, 3]) }),
    ).toMatchObject({ ok: false });
    expect(
      await extractFileText({ name: "empty.txt", type: "text/plain", bytes: new Uint8Array() }),
    ).toMatchObject({ ok: false });
  });
});
