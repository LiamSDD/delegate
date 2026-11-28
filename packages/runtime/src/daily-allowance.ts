import { type ProviderConfig } from "./models";

const DAY_MS = 24 * 60 * 60_000;

const ALLOWANCES = new Map<string, { day: number; used: number }>();

export function resetDailyAllowances(): void {
  ALLOWANCES.clear();
}

export function dailyAllowanceLeft(provider: ProviderConfig, now: number): number | undefined {
  const perDay = provider.limits?.requestsPerDay;
  if (perDay === undefined) return undefined;
  const allowance = ALLOWANCES.get(provider.id);
  const used = allowance?.day === Math.floor(now / DAY_MS) ? allowance.used : 0;
  return Math.max(0, perDay - used);
}

export function dailyAllowanceWaitMs(provider: ProviderConfig, now: number): number {
  if (dailyAllowanceLeft(provider, now) !== 0) return 0;
  return (Math.floor(now / DAY_MS) + 1) * DAY_MS - now;
}

export function takeDailyAllowance(provider: ProviderConfig, now: number): void {
  if (provider.limits?.requestsPerDay === undefined) return;
  const day = Math.floor(now / DAY_MS);
  const allowance = ALLOWANCES.get(provider.id);
  if (allowance?.day === day) allowance.used += 1;
  else ALLOWANCES.set(provider.id, { day, used: 1 });
}
