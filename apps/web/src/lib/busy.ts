const MINUTE_MS = 60_000;
const HOURS_FROM_MINUTES = 90;

export function busyMessage(retryAfterMs: number | undefined): string {
  const minutes =
    retryAfterMs === undefined || !Number.isFinite(retryAfterMs)
      ? 1
      : Math.max(1, Math.ceil(retryAfterMs / MINUTE_MS));
  if (minutes === 1) return "Busy right now. Try again in a minute.";
  if (minutes < HOURS_FROM_MINUTES)
    return `Busy right now. Try again in ${String(minutes)} minutes.`;
  return `Busy right now. Try again in ${String(Math.ceil(minutes / 60))} hours.`;
}
