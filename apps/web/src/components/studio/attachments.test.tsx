import {
  ATTACHMENT_COPY,
  ATTACHMENT_LIMITS,
  type Attachment,
  type FileUsed,
} from "@delegate/studio";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import {
  admissionProblem,
  attachmentRefs,
  attachmentStatus,
  attachmentsBusy,
  type AttachmentItem,
} from "@/lib/studio/attachments";

import { AttachButton, AttachmentChips, FilesUsedList } from "./attachments";

function markup(node: Parameters<typeof renderToString>[0]): string {
  return renderToString(node)
    .replace(/<!-- -->/g, "")
    .replace(/&#x27;/g, "'");
}

const base: Attachment = {
  sha256: "a".repeat(64),
  name: "menu.pdf",
  mediaType: "application/pdf",
  kind: "document",
  format: "PDF",
  bytes: 48_000,
  status: "read",
  chars: 12_340,
  truncated: false,
};

function ready(key: string, attachment: Partial<Attachment>): AttachmentItem {
  const full = { ...base, ...attachment };
  return { key, name: full.name, size: full.bytes, state: { kind: "ready", attachment: full } };
}

const ITEMS: AttachmentItem[] = [
  { key: "r", name: "brief.docx", size: 20_000, state: { kind: "reading" } },
  ready("t", {}),
  ready("i", {
    sha256: "b".repeat(64),
    name: "logo.png",
    kind: "image",
    format: "PNG",
    status: "image",
    chars: 0,
  }),
  ready("u", {
    sha256: "c".repeat(64),
    name: "photo.jpg",
    kind: "image",
    format: "JPEG",
    status: "image_unseen",
    chars: 0,
    note: "Claude Haiku 5.5 can see images: add your own Anthropic key under Settings, Models.",
  }),
  ready("x", {
    sha256: "d".repeat(64),
    name: "scan.pdf",
    status: "unreadable",
    chars: 0,
    note: "Couldn't read: the PDF has no text layer (a scan or images only).",
  }),
  {
    key: "f",
    name: "setup.exe",
    size: 900,
    state: { kind: "failed", reason: "Programs, installers and app packages are not accepted." },
  },
];

function byKey(key: string): AttachmentItem {
  const found = ITEMS.find((item) => item.key === key);
  if (found === undefined) throw new Error(`no item ${key}`);
  return found;
}

describe("attachment chips", () => {
  it("shows a live status per file in plain words", () => {
    const html = markup(
      <AttachmentChips items={ITEMS} onRemove={() => undefined} rulesId="rules" />,
    );
    expect(html).toContain("Reading…");
    expect(html).toContain("Read · 12,340 characters");
    expect(html).toContain("Image · sent to the model");
    expect(html).toContain("Received · the selected model can't see images");
    expect(html).toContain("Claude Haiku 5.5 can see images");
    expect(html).toContain("Couldn't read: the PDF has no text layer (a scan or images only)");
    expect(html).toContain("Couldn't read: Programs, installers and app packages are not accepted");
    expect(html).toContain("PDF · 46.9 KB");
    expect(html).toContain(ATTACHMENT_COPY.rules);
    expect(html).toContain('id="rules"');
  });

  it("gives every chip a labelled remove button", () => {
    const html = markup(<AttachmentChips items={ITEMS} onRemove={() => undefined} />);
    for (const item of ITEMS) expect(html).toContain(`aria-label="Remove ${item.name}"`);
    expect(html).toContain('aria-label="Attached files"');
  });

  it("renders nothing when no file is attached", () => {
    expect(markup(<AttachmentChips items={[]} onRemove={() => undefined} />)).toBe("");
  });

  it("marks a cut file and keeps the tone honest", () => {
    expect(
      attachmentStatus(ready("c", { truncated: true, chars: ATTACHMENT_LIMITS.fileChars })),
    ).toEqual({
      label: "Read · 20,000 characters (cut to fit)",
      tone: "success",
    });
    expect(attachmentStatus(byKey("u")).tone).toBe("warning");
    expect(attachmentStatus(byKey("x")).tone).toBe("danger");
  });

  it("sends only files that were read, once each, and waits while one is reading", () => {
    expect(attachmentsBusy(ITEMS)).toBe(true);
    expect(attachmentRefs([...ITEMS, ready("dup", {})])).toEqual([
      "a".repeat(64),
      "b".repeat(64),
      "c".repeat(64),
    ]);
  });

  it("refuses files over the caps before uploading them", () => {
    expect(admissionProblem([], { size: ATTACHMENT_LIMITS.fileBytes + 1 })).toMatch(/10 MB each/);
    const full = Array.from({ length: ATTACHMENT_LIMITS.files }, (_, index) =>
      ready(String(index), {}),
    );
    expect(admissionProblem(full, { size: 10 })).toMatch(/only 10 files/);
    const heavy = [
      ready("h1", { bytes: 9 * 1024 * 1024 }),
      ready("h2", { bytes: 9 * 1024 * 1024 }),
    ];
    expect(admissionProblem(heavy, { size: 8 * 1024 * 1024 })).toMatch(/25 MB in all/);
    expect(admissionProblem([], { size: 0 })).toMatch(/empty/);
  });

  it("offers a keyboard-reachable attach button", () => {
    const html = markup(<AttachButton onFiles={() => undefined} />);
    expect(html).toContain('aria-label="Attach files"');
    expect(html).toContain('type="file"');
    expect(html).toContain("multiple");
  });
});

describe("files used", () => {
  it("lists what each file gave the build", () => {
    const files: FileUsed[] = [
      {
        sha256: "a".repeat(64),
        name: "menu.pdf",
        mediaType: "application/pdf",
        kind: "document",
        format: "PDF",
        bytes: 48_000,
        status: "read",
        charsUsed: 12_340,
        facts: 3,
        injectionSuspected: true,
        note: "Text addressed to an AI was found and left out.",
      },
      {
        sha256: "b".repeat(64),
        name: "logo.png",
        mediaType: "image/png",
        kind: "image",
        format: "PNG",
        bytes: 2_000,
        status: "image",
        charsUsed: 0,
        facts: 1,
        injectionSuspected: false,
        servedBy: { provider: "anthropic", model: "claude-haiku-5-5" },
      },
    ];
    const html = markup(<FilesUsedList files={files} />);
    expect(html).toContain("Files used");
    expect(html).toContain("Read · 12,340 characters · 3 facts used");
    expect(html).toContain("Image · seen by claude-haiku-5-5 · 1 fact used");
    expect(html).toContain("Instructions to an AI left out");
    expect(markup(<FilesUsedList files={[]} />)).toBe("");
  });
});
