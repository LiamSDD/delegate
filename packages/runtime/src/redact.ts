const REDACTED = "[redacted]";

const KEY_SHAPES: readonly RegExp[] = [
  /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{8,}/g,
  /(?<![A-Za-z0-9])nvapi-[A-Za-z0-9_-]{8,}/g,
  /(?<![A-Za-z0-9])gsk_[A-Za-z0-9]{8,}/g,
  /(?<![A-Za-z0-9])xai-[A-Za-z0-9]{8,}/g,
  /(?<![A-Za-z0-9])csk-[A-Za-z0-9]{8,}/g,
  /(?<![A-Za-z0-9])pplx-[A-Za-z0-9]{8,}/g,
  /(?<![A-Za-z0-9])hf_[A-Za-z0-9]{8,}/g,
  /(?<![A-Za-z0-9])AIza[0-9A-Za-z_-]{20,}/g,
  /(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g,
];

const BEARER_VALUE = /(Bearer\s+)(?!\[redacted\])[^\s"',;]+/gi;

export function redactSecrets(text: string, known: readonly string[] = []): string {
  let result = text;
  const values = [...new Set(known.filter((value) => value.length > 0))].sort(
    (a, b) => b.length - a.length,
  );
  for (const value of values) result = result.split(value).join(REDACTED);
  for (const shape of KEY_SHAPES) result = result.replace(shape, REDACTED);
  return result.replace(BEARER_VALUE, `$1${REDACTED}`);
}
