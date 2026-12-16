import type { Weekday } from "./config";

export interface LocalDate {
  year: number;
  month: number;
  day: number;
}

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_HOUR = 60 * 60_000;
const MS_PER_DAY = 24 * MS_PER_HOUR;

const JS_WEEKDAYS: Weekday[] = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
];

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function partsFormatter(timeZone: string): Intl.DateTimeFormat {
  const cached = formatterCache.get(timeZone);
  if (cached) {
    return cached;
  }

  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  formatterCache.set(timeZone, formatter);
  return formatter;
}

function utcMsFromParts(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
): number {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(hour, minute, second, 0);
  return date.getTime();
}

interface WallClockParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function wallClockParts(instantMs: number, timeZone: string): WallClockParts {
  const parts = partsFormatter(timeZone).formatToParts(new Date(instantMs));
  let year = 0;
  let month = 0;
  let day = 0;
  let hour = 0;
  let minute = 0;
  let second = 0;

  for (const part of parts) {
    switch (part.type) {
      case "year":
        year = Number(part.value);
        break;
      case "month":
        month = Number(part.value);
        break;
      case "day":
        day = Number(part.value);
        break;
      case "hour":
        hour = Number(part.value);
        break;
      case "minute":
        minute = Number(part.value);
        break;
      case "second":
        second = Number(part.value);
        break;
      default:
        break;
    }
  }

  return { year, month, day, hour, minute, second };
}

function wallClockMs(instantMs: number, timeZone: string): number {
  const { year, month, day, hour, minute, second } = wallClockParts(
    instantMs,
    timeZone,
  );
  return utcMsFromParts(year, month, day, hour, minute, second);
}

function zoneOffsetMs(instantMs: number, timeZone: string): number {
  const wholeSecond = Math.floor(instantMs / 1000) * 1000;
  return wallClockMs(wholeSecond, timeZone) - wholeSecond;
}

export function hostLocalDateParts(instant: Date, timeZone: string): LocalDate {
  const { year, month, day } = wallClockParts(instant.getTime(), timeZone);
  return { year, month, day };
}

/**
 * Converts local wall-clock time in an IANA time zone to a UTC instant.
 *
 * - Ambiguous local time (fall-back overlap): returns the earlier instant.
 * - Nonexistent local time (spring-forward gap): returns the first existing
 *   instant after the skipped wall-clock time.
 */
export function localDateTimeToUtc(
  date: LocalDate,
  hour: number,
  minute: number,
  timeZone: string,
): Date {
  const wallMs = utcMsFromParts(date.year, date.month, date.day, hour, minute);

  const candidateOffsets = new Set<number>();
  for (const deltaHours of [-48, -24, -12, 0, 12, 24, 48]) {
    candidateOffsets.add(
      zoneOffsetMs(wallMs + deltaHours * MS_PER_HOUR, timeZone),
    );
  }

  const validCandidates: number[] = [];
  for (const offset of candidateOffsets) {
    const instantMs = wallMs - offset;
    if (
      zoneOffsetMs(instantMs, timeZone) === offset &&
      wallClockMs(instantMs, timeZone) === wallMs
    ) {
      validCandidates.push(instantMs);
    }
  }

  if (validCandidates.length > 0) {
    return new Date(Math.min(...validCandidates));
  }

  // Gap: find the earliest instant whose local wall clock is at or after the
  // requested local time (the transition itself).
  let low = wallMs - MS_PER_DAY;
  let high = wallMs + MS_PER_DAY;

  while (wallClockMs(low, timeZone) >= wallMs) {
    low -= MS_PER_DAY;
  }
  while (wallClockMs(high, timeZone) < wallMs) {
    high += MS_PER_DAY;
  }

  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (wallClockMs(mid, timeZone) >= wallMs) {
      high = mid;
    } else {
      low = mid + 1;
    }
  }

  return new Date(low);
}

export function isLaterAmbiguousLocalTime(
  instantMs: number,
  timeZone: string,
): boolean {
  const parts = wallClockParts(instantMs, timeZone);
  const earlierMs = localDateTimeToUtc(
    { year: parts.year, month: parts.month, day: parts.day },
    parts.hour,
    parts.minute,
    timeZone,
  ).getTime();
  if (earlierMs === instantMs) {
    return false;
  }
  return wallClockMs(earlierMs, timeZone) === wallClockMs(instantMs, timeZone);
}

export function parseLocalDate(value: string): LocalDate | null {
  const match = DATE_PATTERN.exec(value);
  if (!match) {
    return null;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }

  const check = new Date(utcMsFromParts(year, month, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }

  return { year, month, day };
}

export function addDays(date: LocalDate, days: number): LocalDate {
  const value = new Date(utcMsFromParts(date.year, date.month, date.day));
  value.setUTCDate(value.getUTCDate() + days);
  return {
    year: value.getUTCFullYear(),
    month: value.getUTCMonth() + 1,
    day: value.getUTCDate(),
  };
}

export function compareDates(a: LocalDate, b: LocalDate): number {
  return a.year - b.year || a.month - b.month || a.day - b.day;
}

export function weekdayOf(date: LocalDate): Weekday {
  const jsDay = new Date(
    utcMsFromParts(date.year, date.month, date.day),
  ).getUTCDay();
  return JS_WEEKDAYS[jsDay] ?? "sunday";
}
