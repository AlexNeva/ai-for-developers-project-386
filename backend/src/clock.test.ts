import { describe, expect, test } from "bun:test";
import { systemClock } from "./clock";
import { hostLocalDateParts } from "./hostTime";

describe("clock", () => {
  test("systemClock returns the current date", () => {
    const before = Date.now();
    const now = systemClock.now();
    const after = Date.now();

    expect(now).toBeInstanceOf(Date);
    expect(now.getTime()).toBeGreaterThanOrEqual(before);
    expect(now.getTime()).toBeLessThanOrEqual(after);
  });
});

describe("host-local date helpers", () => {
  test("converts the UTC instant into host time zone date parts", () => {
    const instant = new Date("2026-12-16T22:30:00.000Z");

    expect(hostLocalDateParts(instant, "Europe/Moscow")).toEqual({
      year: 2026,
      month: 12,
      day: 17,
    });
    expect(hostLocalDateParts(instant, "UTC")).toEqual({
      year: 2026,
      month: 12,
      day: 16,
    });
    expect(hostLocalDateParts(instant, "America/Los_Angeles")).toEqual({
      year: 2026,
      month: 12,
      day: 16,
    });
    expect(hostLocalDateParts(instant, "Asia/Tokyo")).toEqual({
      year: 2026,
      month: 12,
      day: 17,
    });
  });

  test("handles year boundaries and zero-padded parts", () => {
    const instant = new Date("2026-01-01T00:30:00.000Z");

    expect(hostLocalDateParts(instant, "America/New_York")).toEqual({
      year: 2025,
      month: 12,
      day: 31,
    });
    expect(
      hostLocalDateParts(new Date("2026-03-05T12:00:00.000Z"), "UTC"),
    ).toEqual({
      year: 2026,
      month: 3,
      day: 5,
    });
  });
});
