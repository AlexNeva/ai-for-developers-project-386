import type { Database } from "bun:sqlite";
import type { Clock } from "./clock";
import type { HostConfig } from "./config";
import type { ErrorDetail } from "./errors";
import {
  addDays,
  compareDates,
  hostLocalDateParts,
  isLaterAmbiguousLocalTime,
  type LocalDate,
  localDateTimeToUtc,
  parseLocalDate,
  weekdayOf,
} from "./hostTime";

export interface Slot {
  startAt: string;
  endAt: string;
}

export interface SlotRangeQuery {
  from?: string;
  to?: string;
}

export interface BookingInterval {
  startMs: number;
  endMs: number;
}

export type SlotRangeValidation =
  | { ok: true; from?: LocalDate; to?: LocalDate }
  | { ok: false; details: ErrorDetail[] };

const SLOT_STEP_MS = 15 * 60_000;
const WINDOW_DAYS = 14;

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
        if (isLaterAmbiguousLocalTime(startMs, config.timezone)) {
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
