import type { Database } from "bun:sqlite";
import { type Clock, hostLocalDateParts } from "./clock";
import type { HostConfig, Weekday } from "./config";
import type { ErrorDetail } from "./errors";

export interface Slot {
  startAt: string;
  endAt: string;
}

export interface SlotRangeQuery {
  from?: string;
  to?: string;
}

export interface LocalDate {
  year: number;
  month: number;
  day: number;
}

export interface BookingInterval {
  startMs: number;
  endMs: number;
}

export type SlotRangeValidation =
  | { ok: true; from?: LocalDate; to?: LocalDate }
  | { ok: false; details: ErrorDetail[] };

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const SLOT_STEP_MS = 15 * 60_000;
const WINDOW_DAYS = 14;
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

function wallClockMs(instantMs: number, timeZone: string): number {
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

  return utcMsFromParts(year, month, day, hour, minute, second);
}

function zoneOffsetMs(instantMs: number, timeZone: string): number {
  const wholeSecond = Math.floor(instantMs / 1000) * 1000;
  return wallClockMs(wholeSecond, timeZone) - wholeSecond;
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

export function formatLocalDate(date: LocalDate): string {
  return `${String(date.year).padStart(4, "0")}-${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")}`;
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

function addDays(date: LocalDate, days: number): LocalDate {
  const value = new Date(utcMsFromParts(date.year, date.month, date.day));
  value.setUTCDate(value.getUTCDate() + days);
  return {
    year: value.getUTCFullYear(),
    month: value.getUTCMonth() + 1,
    day: value.getUTCDate(),
  };
}

function compareDates(a: LocalDate, b: LocalDate): number {
  return a.year - b.year || a.month - b.month || a.day - b.day;
}

function weekdayOf(date: LocalDate): Weekday {
  const jsDay = new Date(
    utcMsFromParts(date.year, date.month, date.day),
  ).getUTCDay();
  return JS_WEEKDAYS[jsDay] ?? "sunday";
}

function parseTime(time: string): { hour: number; minute: number } {
  const [hourPart, minutePart] = time.split(":");
  return {
    hour: Number(hourPart ?? 0),
    minute: Number(minutePart ?? 0),
  };
}

export function validateSlotRangeQuery(
  query: SlotRangeQuery,
): SlotRangeValidation {
  const details: ErrorDetail[] = [];

  let from: LocalDate | undefined;
  let to: LocalDate | undefined;

  if (query.from !== undefined) {
    const parsed = parseLocalDate(query.from);
    if (!parsed) {
      details.push({
        field: "from",
        message: "Дата должна быть корректной датой в формате YYYY-MM-DD.",
      });
    } else {
      from = parsed;
    }
  }

  if (query.to !== undefined) {
    const parsed = parseLocalDate(query.to);
    if (!parsed) {
      details.push({
        field: "to",
        message: "Дата должна быть корректной датой в формате YYYY-MM-DD.",
      });
    } else {
      to = parsed;
    }
  }

  if (from && to && compareDates(from, to) > 0) {
    details.push({
      field: "from",
      message: "Дата начала не может быть позже даты окончания.",
    });
  }

  if (details.length > 0) {
    return { ok: false, details };
  }

  return { ok: true, from, to };
}

export function listBookingIntervals(db: Database): BookingInterval[] {
  const rows = db
    .query("SELECT start_at AS startAt, end_at AS endAt FROM bookings")
    .all() as Array<{ startAt: string; endAt: string }>;

  const intervals: BookingInterval[] = [];
  for (const row of rows) {
    const startMs = Date.parse(row.startAt);
    const endMs = Date.parse(row.endAt);
    if (Number.isFinite(startMs) && Number.isFinite(endMs)) {
      intervals.push({ startMs, endMs });
    }
  }
  return intervals;
}

export interface GenerateSlotsInput {
  config: HostConfig;
  clock: Clock;
  durationMinutes: number;
  range: { from?: LocalDate; to?: LocalDate };
  bookings: BookingInterval[];
}

function generateSlotCandidates({
  config,
  clock,
  durationMinutes,
  range,
}: Omit<GenerateSlotsInput, "bookings">): Slot[] {
  const now = clock.now();
  const nowMs = now.getTime();
  const today = hostLocalDateParts(now, config.timezone);
  const lastWindowDate = addDays(today, WINDOW_DAYS - 1);

  const requestedFrom = range.from ?? today;
  const requestedTo = range.to ?? lastWindowDate;
  const startDate =
    compareDates(requestedFrom, today) < 0 ? today : requestedFrom;
  const endDate =
    compareDates(requestedTo, lastWindowDate) > 0
      ? lastWindowDate
      : requestedTo;

  if (compareDates(startDate, endDate) > 0) {
    return [];
  }

  const windowStartMs = localDateTimeToUtc(
    today,
    0,
    0,
    config.timezone,
  ).getTime();
  const windowEndMs = localDateTimeToUtc(
    addDays(today, WINDOW_DAYS),
    0,
    0,
    config.timezone,
  ).getTime();
  const durationMs = durationMinutes * 60_000;

  const slots: Slot[] = [];
  const seen = new Set<string>();

  for (
    let date = startDate;
    compareDates(date, endDate) <= 0;
    date = addDays(date, 1)
  ) {
    const intervals = config.workingHours[weekdayOf(date)] ?? [];
    for (const interval of intervals) {
      const startTime = parseTime(interval.start);
      const endTime = parseTime(interval.end);
      const intervalStartMs = localDateTimeToUtc(
        date,
        startTime.hour,
        startTime.minute,
        config.timezone,
      ).getTime();
      const intervalEndMs = localDateTimeToUtc(
        date,
        endTime.hour,
        endTime.minute,
        config.timezone,
      ).getTime();

      for (
        let startMs = intervalStartMs;
        startMs + durationMs <= intervalEndMs;
        startMs += SLOT_STEP_MS
      ) {
        const endMs = startMs + durationMs;

        if (startMs < windowStartMs || endMs > windowEndMs) {
          continue;
        }
        if (startMs <= nowMs) {
          continue;
        }

        const slot: Slot = {
          startAt: new Date(startMs).toISOString(),
          endAt: new Date(endMs).toISOString(),
        };
        const key = `${slot.startAt}|${slot.endAt}`;
        if (!seen.has(key)) {
          seen.add(key);
          slots.push(slot);
        }
      }
    }
  }

  slots.sort(
    (a, b) =>
      Date.parse(a.startAt) - Date.parse(b.startAt) ||
      Date.parse(a.endAt) - Date.parse(b.endAt),
  );

  return slots;
}

export function generateAvailableSlots(input: GenerateSlotsInput): Slot[] {
  const slots = generateSlotCandidates(input);

  if (input.bookings.length === 0) {
    return slots;
  }

  return slots.filter((slot) => {
    const startMs = Date.parse(slot.startAt);
    const endMs = Date.parse(slot.endAt);
    return !input.bookings.some(
      (booking) => startMs < booking.endMs && booking.startMs < endMs,
    );
  });
}

export function isValidSlotStart({
  config,
  clock,
  durationMinutes,
  startAtMs,
}: {
  config: HostConfig;
  clock: Clock;
  durationMinutes: number;
  startAtMs: number;
}): boolean {
  if (!Number.isFinite(startAtMs)) {
    return false;
  }

  const localDate = hostLocalDateParts(new Date(startAtMs), config.timezone);
  const candidates = generateSlotCandidates({
    config,
    clock,
    durationMinutes,
    range: { from: localDate, to: localDate },
  });

  return candidates.some((slot) => Date.parse(slot.startAt) === startAtMs);
}
