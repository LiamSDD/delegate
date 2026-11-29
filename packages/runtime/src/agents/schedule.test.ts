import { describe, expect, it } from "vitest";

import { latestScheduledFire, nextScheduledFire } from "./schedule";

const schedule = (time: string, timezone: string) => ({
  kind: "schedule" as const,
  time,
  timezone,
});

describe("nextScheduledFire", () => {
  it("is today's time while it is still ahead, otherwise tomorrow's", () => {
    expect(
      nextScheduledFire(schedule("08:30", "Europe/Paris"), new Date("2099-01-15T06:00:00Z")),
    ).toEqual(new Date("2099-01-15T07:30:00Z"));
    expect(
      nextScheduledFire(schedule("08:30", "Europe/Paris"), new Date("2099-01-15T07:30:00Z")),
    ).toEqual(new Date("2099-01-16T07:30:00Z"));
  });

  it("keeps the wall-clock time across a daylight-saving change and a month end", () => {
    expect(
      nextScheduledFire(schedule("08:00", "Europe/Paris"), new Date("2099-03-28T12:00:00Z")),
    ).toEqual(new Date("2099-03-29T06:00:00Z"));
    expect(nextScheduledFire(schedule("00:15", "UTC"), new Date("2099-01-31T23:00:00Z"))).toEqual(
      new Date("2099-02-01T00:15:00Z"),
    );
  });
});

describe("latestScheduledFire", () => {
  it("is today's time once it has passed, in the trigger's time zone", () => {
    expect(
      latestScheduledFire(schedule("08:00", "Europe/Paris"), new Date("2099-01-15T09:15:00Z")),
    ).toEqual(new Date("2099-01-15T07:00:00Z"));
    expect(
      latestScheduledFire(schedule("08:00", "Europe/Paris"), new Date("2099-07-15T09:15:00Z")),
    ).toEqual(new Date("2099-07-15T06:00:00Z"));
  });

  it("is yesterday's time before today's has come, so a daily sweep still catches it", () => {
    expect(latestScheduledFire(schedule("21:30", "UTC"), new Date("2099-01-15T04:17:00Z"))).toEqual(
      new Date("2099-01-14T21:30:00Z"),
    );
    expect(
      latestScheduledFire(schedule("08:00", "Europe/Paris"), new Date("2099-03-01T06:59:00Z")),
    ).toEqual(new Date("2099-02-28T07:00:00Z"));
  });

  it("follows the local date across the date line", () => {
    expect(
      latestScheduledFire(schedule("09:00", "Pacific/Auckland"), new Date("2099-01-15T21:00:00Z")),
    ).toEqual(new Date("2099-01-15T20:00:00Z"));
  });

  it("keeps the wall-clock time across a daylight-saving change", () => {
    expect(
      latestScheduledFire(schedule("08:00", "Europe/Paris"), new Date("2099-03-29T12:00:00Z")),
    ).toEqual(new Date("2099-03-29T06:00:00Z"));
    expect(
      latestScheduledFire(schedule("08:00", "Europe/Paris"), new Date("2099-03-28T12:00:00Z")),
    ).toEqual(new Date("2099-03-28T07:00:00Z"));
  });
});
