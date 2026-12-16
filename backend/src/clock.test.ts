import { describe, expect, test } from "bun:test";
import {
  type Clock,
  hostLocalDate,
  hostLocalDateParts,
  hostToday,
  systemClock,
} from "./clock";

function fixedClock(iso: string): Clock {
  const instant = new Date(iso);
  return { now: () => instant };
}

describe("host-local date helpers", () => {
  test("converts the UTC instant into the host time zone date", () => {
    const instant = new Date("2026-12-16T22:30:00.000Z");

    expect(hostLocalDate(instant, "Europe/Moscow")).toBe("2026-12-17");
    expect(hostLocalDate(instant, "UTC")).toBe("2026-12-16");
    expect(hostLocalDate(instant, "America/Los_Angeles")).toBe("2026-12-16");
    expect(hostLocalDate(instant, "Asia/Tokyo")).toBe("2026-12-17");
  });

  test("handles year boundaries and zero-padded parts", () => {
    const instant = new Date("2026-01-01T00:30:00.000Z");

    expect(hostLocalDate(instant, "America/New_York")).toBe("2025-12-31");
    expect(hostLocalDateParts(instant, "Europe/Moscow")).toEqual({
      year: 2026,
      month: 1,
      day: 1,
    });
    expect(hostLocalDate(new Date("2026-03-05T12:00:00.000Z"), "UTC")).toBe(
      "2026-03-05",
    );
  });

  test("hostToday uses the injected clock instead of the global Date", () => {
    const clock = fixedClock("2026-12-16T22:30:00.000Z");

    expect(hostToday(clock, "Europe/Moscow")).toBe("2026-12-17");
    expect(hostToday(clock, "UTC")).toBe("2026-12-16");
  });

  test("systemClock returns the current date", () => {
    const before = Date.now();
    const now = systemClock.now();
    const after = Date.now();

    expect(now).toBeInstanceOf(Date);
    expect(now.getTime()).toBeGreaterThanOrEqual(before);
    expect(now.getTime()).toBeLessThanOrEqual(after);
  });
});
