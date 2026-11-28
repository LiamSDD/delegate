export interface ZipEntry {
  path: string;
  bytes: Uint8Array;
}

const CRC_TABLE: Uint32Array = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1)
      value = (value & 1) === 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    table[index] = value >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

const MAX_ENTRIES = 0xffff;
const MAX_BYTES = 0xfffffffe;
const UTF8_NAMES = 0x0800;
const VERSION_STORED = 10;
const MADE_BY_UNIX = (3 << 8) | 20;
const REGULAR_FILE = (0o100644 << 16) >>> 0;
const DOS_TIME = 0;
const DOS_DATE = (0 << 9) | (1 << 5) | 1;

const ENTRY_PATH = /^(?!\/)(?!.*(?:^|\/)\.{1,2}(?:\/|$))(?!.*\/\/)[^\\\0]{1,240}$/;

export class ZipError extends Error {
  override readonly name = "ZipError";
}

function header(size: number): { bytes: Uint8Array; view: DataView } {
  const bytes = new Uint8Array(size);
  return { bytes, view: new DataView(bytes.buffer) };
}

export function createStoredZip(entries: readonly ZipEntry[]): Uint8Array {
  if (entries.length === 0 || entries.length > MAX_ENTRIES)
    throw new ZipError("A zip holds between 1 and 65,535 entries");
  const encoder = new TextEncoder();
  const seen = new Set<string>();
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const entry of entries) {
    if (!ENTRY_PATH.test(entry.path) || entry.path.endsWith("/"))
      throw new ZipError(`Refusing the entry name ${JSON.stringify(entry.path.slice(0, 80))}`);
    if (seen.has(entry.path)) throw new ZipError(`Duplicate entry ${entry.path}`);
    seen.add(entry.path);
    const name = encoder.encode(entry.path);
    const size = entry.bytes.byteLength;
    if (size > MAX_BYTES || offset > MAX_BYTES) throw new ZipError("The zip would need zip64");
    const crc = crc32(entry.bytes);

    const local = header(30 + name.byteLength);
    local.view.setUint32(0, 0x04034b50, true);
    local.view.setUint16(4, VERSION_STORED, true);
    local.view.setUint16(6, UTF8_NAMES, true);
    local.view.setUint16(8, 0, true);
    local.view.setUint16(10, DOS_TIME, true);
    local.view.setUint16(12, DOS_DATE, true);
    local.view.setUint32(14, crc, true);
    local.view.setUint32(18, size, true);
    local.view.setUint32(22, size, true);
    local.view.setUint16(26, name.byteLength, true);
    local.view.setUint16(28, 0, true);
    local.bytes.set(name, 30);

    const record = header(46 + name.byteLength);
    record.view.setUint32(0, 0x02014b50, true);
    record.view.setUint16(4, MADE_BY_UNIX, true);
    record.view.setUint16(6, VERSION_STORED, true);
    record.view.setUint16(8, UTF8_NAMES, true);
    record.view.setUint16(10, 0, true);
    record.view.setUint16(12, DOS_TIME, true);
    record.view.setUint16(14, DOS_DATE, true);
    record.view.setUint32(16, crc, true);
    record.view.setUint32(20, size, true);
    record.view.setUint32(24, size, true);
    record.view.setUint16(28, name.byteLength, true);
    record.view.setUint16(30, 0, true);
    record.view.setUint16(32, 0, true);
    record.view.setUint16(34, 0, true);
    record.view.setUint16(36, 0, true);
    record.view.setUint32(38, REGULAR_FILE, true);
    record.view.setUint32(42, offset, true);
    record.bytes.set(name, 46);

    parts.push(local.bytes, entry.bytes);
    central.push(record.bytes);
    offset += local.bytes.byteLength + size;
  }
  const centralSize = central.reduce((sum, part) => sum + part.byteLength, 0);
  if (offset + centralSize > MAX_BYTES) throw new ZipError("The zip would need zip64");
  const end = header(22);
  end.view.setUint32(0, 0x06054b50, true);
  end.view.setUint16(4, 0, true);
  end.view.setUint16(6, 0, true);
  end.view.setUint16(8, entries.length, true);
  end.view.setUint16(10, entries.length, true);
  end.view.setUint32(12, centralSize, true);
  end.view.setUint32(16, offset, true);
  end.view.setUint16(20, 0, true);

  const all = [...parts, ...central, end.bytes];
  const out = new Uint8Array(all.reduce((sum, part) => sum + part.byteLength, 0));
  let at = 0;
  for (const part of all) {
    out.set(part, at);
    at += part.byteLength;
  }
  return out;
}

export interface ReadZipEntry {
  path: string;
  crc: number;
  bytes: Uint8Array;
}

export function readStoredZip(zip: Uint8Array): ReadZipEntry[] {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const endAt = zip.byteLength - 22;
  if (endAt < 0 || view.getUint32(endAt, true) !== 0x06054b50)
    throw new ZipError("No end of central directory record");
  const count = view.getUint16(endAt + 10, true);
  let at = view.getUint32(endAt + 16, true);
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const entries: ReadZipEntry[] = [];
  for (let index = 0; index < count; index += 1) {
    if (view.getUint32(at, true) !== 0x02014b50) throw new ZipError("Bad central record");
    const crc = view.getUint32(at + 16, true);
    const size = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const extra = view.getUint16(at + 30, true);
    const comment = view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    const path = decoder.decode(zip.subarray(at + 46, at + 46 + nameLength));
    const localName = view.getUint16(local + 26, true);
    const localExtra = view.getUint16(local + 28, true);
    const start = local + 30 + localName + localExtra;
    entries.push({ path, crc, bytes: zip.subarray(start, start + size) });
    at += 46 + nameLength + extra + comment;
  }
  return entries;
}
