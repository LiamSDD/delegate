const MINUTE_MS = 60_000;

export function busyMessage(retryAfterMs: number | undefined): string {
  const minutes =
    retryAfterMs === undefined || !Number.isFinite(retryAfterMs)
      ? 1
      : Math.max(1, Math.ceil(retryAfterMs / MINUTE_MS));
  return minutes === 1
    ? "Busy right now. Try again in a minute."
    : `Busy right now. Try again in ${String(minutes)} minutes.`;
}
