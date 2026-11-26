function group(digits: string): string {
  let out = "";
  for (let index = 0; index < digits.length; index += 1) {
    if (index > 0 && (digits.length - index) % 3 === 0) out += ",";
    out += digits.charAt(index);
  }
  return out;
}

export function formatNumber(value: number, format = "number"): string {
  if (!Number.isFinite(value)) return "—";
  const decimals = format === "decimal" ? 2 : format === "percent" ? 1 : 2;
  const fixed = Math.abs(value).toFixed(decimals);
  const [whole = "0", rawFraction = ""] = fixed.split(".");
  const fraction = format === "decimal" ? rawFraction : rawFraction.replace(/0+$/, "");
  const sign = value < 0 && Number(fixed) !== 0 ? "−" : "";
  const body = `${sign}${group(whole)}${fraction === "" ? "" : `.${fraction}`}`;
  return format === "percent" ? `${body}%` : body;
}

export function formatCompact(value: number): string {
  const size = Math.abs(value);
  if (size >= 1_000_000_000) return `${formatNumber(Math.round(value / 100_000_000) / 10)}B`;
  if (size >= 1_000_000) return `${formatNumber(Math.round(value / 100_000) / 10)}M`;
  if (size >= 10_000) return `${formatNumber(Math.round(value / 100) / 10)}k`;
  return formatNumber(Math.round(value * 100) / 100);
}

export function niceStep(range: number, ticks: number): number {
  if (range <= 0 || !Number.isFinite(range)) return 1;
  const raw = range / ticks;
  const power = 10 ** Math.floor(Math.log10(raw));
  const fraction = raw / power;
  const nice =
    fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 2.5 ? 2.5 : fraction <= 5 ? 5 : 10;
  return nice * power;
}

export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
