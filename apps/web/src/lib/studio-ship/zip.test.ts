import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { crc32, createStoredZip, readStoredZip, ZipError } from "./zip";

const encoder = new TextEncoder();
const scratch = mkdtempSync(path.join(tmpdir(), "studio-zip-"));

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

function unzip(args: string[]): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync("unzip", args, { encoding: "utf8" });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

describe("CRC-32", () => {
  it("matches the published check values", () => {
    expect(crc32(new Uint8Array())).toBe(0);
    expect(crc32(encoder.encode("123456789"))).toBe(0xcbf43926);
    expect(crc32(encoder.encode("The quick brown fox jumps over the lazy dog"))).toBe(0x414fa339);
    expect(crc32(encoder.encode("a"))).toBe(0xe8b7be43);
    expect(crc32(new Uint8Array(1024).fill(0xff))).toBe(crc32(new Uint8Array(1024).fill(0xff)));
  });
});

describe("store-only zip writer", () => {
  const entries = [
    { path: "site/index.html", bytes: encoder.encode("<!doctype html><p>Hello, Leeds</p>\n") },
    { path: "site/assets/kit.css", bytes: encoder.encode("body{margin:0}\n") },
    { path: "site/café/menü.txt", bytes: encoder.encode("Grüße ✓\n") },
    { path: "site/empty.txt", bytes: new Uint8Array() },
  ];

  it("writes an archive the system unzip tests clean and extracts byte for byte", () => {
    const zip = createStoredZip(entries);
    const file = path.join(scratch, "site.zip");
    writeFileSync(file, zip);
    const tested = unzip(["-t", file]);
    expect(tested.stderr).toBe("");
    expect(tested.status).toBe(0);
    expect(tested.stdout).toContain("No errors detected");
    const out = path.join(scratch, "out");
    expect(unzip(["-q", "-o", file, "-d", out]).status).toBe(0);
    for (const entry of entries)
      expect(new Uint8Array(readFileSync(path.join(out, entry.path)))).toEqual(entry.bytes);
  });

  it("is deterministic and reads back with the same names and checksums", () => {
    const first = createStoredZip(entries);
    expect(createStoredZip(entries)).toEqual(first);
    const read = readStoredZip(first);
    expect(read.map((entry) => entry.path)).toEqual(entries.map((entry) => entry.path));
    for (const [index, entry] of read.entries()) {
      expect(entry.bytes).toEqual(entries[index]?.bytes);
      expect(entry.crc).toBe(crc32(entry.bytes));
    }
  });

  it("refuses names that would escape the folder, absolute paths, duplicates and an empty archive", () => {
    for (const bad of ["../evil.sh", "/etc/passwd", "a/../../b", "a\\b", "a//b", "dir/", ""])
      expect(() => createStoredZip([{ path: bad, bytes: new Uint8Array([1]) }]), bad).toThrow(
        ZipError,
      );
    expect(() =>
      createStoredZip([
        { path: "a.txt", bytes: new Uint8Array() },
        { path: "a.txt", bytes: new Uint8Array() },
      ]),
    ).toThrow(ZipError);
    expect(() => createStoredZip([])).toThrow(ZipError);
  });
});
