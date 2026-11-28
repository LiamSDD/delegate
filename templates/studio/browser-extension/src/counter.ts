export const COUNT_KEY = "count";

export function readCount(stored: Record<string, unknown>): number {
  const value = stored[COUNT_KEY];
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : 0;
}

export function label(count: number): string {
  return count === 1 ? "Clicked once" : `Clicked ${String(count)} times`;
}
