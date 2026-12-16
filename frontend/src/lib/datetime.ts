const LOCAL_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const BOOKING_WINDOW_DAYS = 14;

interface LocalDateParts {
  year: number;
  month: number;
  day: number;
}

function parseLocalDate(value: string): LocalDateParts {
  const match = LOCAL_DATE_PATTERN.exec(value);
  if (!match) {
    throw new Error(`Invalid local date: ${value}`);
  }

  const [year, month, day] = [match[1], match[2], match[3]].map(Number) as [
    number,
    number,
    number,
  ];
  return { year, month, day };
}

function dateFromLocalDate(value: string): Date {
  const { year, month, day } = parseLocalDate(value);
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(12, 0, 0, 0);
  return date;
}

function formatLocalDateParts({ year, month, day }: LocalDateParts): string {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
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
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(instantMs));

  const values: Record<string, number> = {};
  for (const part of parts) {
    if (part.type !== "literal") {
      values[part.type] = Number(part.value);
    }
  }
  return utcMsFromParts(
    values.year ?? 0,
    values.month ?? 0,
    values.day ?? 0,
    values.hour ?? 0,
    values.minute ?? 0,
    values.second ?? 0,
  );
}

function zoneOffsetMs(instantMs: number, timeZone: string): number {
  const wholeSecond = Math.floor(instantMs / 1000) * 1000;
  return wallClockMs(wholeSecond, timeZone) - wholeSecond;
}

/**
 * Returns an instant inside the given host-local date (local noon by default)
 * so timezone offsets can be rendered for the displayed day across DST changes.
 */
export function hostLocalDateInstant(
  value: string,
  timeZone: string,
  hour = 12,
  minute = 0,
): Date {
  const { year, month, day } = parseLocalDate(value);
  const wallMs = utcMsFromParts(year, month, day, hour, minute);
  const offsets = new Set<number>();
  for (const deltaHours of [-24, -12, 0, 12, 24]) {
    offsets.add(zoneOffsetMs(wallMs + deltaHours * 60 * 60_000, timeZone));
  }

  const candidates: number[] = [];
  for (const offset of offsets) {
    const instantMs = wallMs - offset;
    if (
      zoneOffsetMs(instantMs, timeZone) === offset &&
      wallClockMs(instantMs, timeZone) === wallMs
    ) {
      candidates.push(instantMs);
    }
  }

  if (candidates.length > 0) {
    return new Date(Math.min(...candidates));
  }
  return new Date(wallMs - zoneOffsetMs(wallMs, timeZone));
}

export function hostLocalDate(
  instant: Date | string,
  timeZone: string,
): string {
  const date = typeof instant === "string" ? new Date(instant) : instant;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);

  let year = 0;
  let month = 0;
  let day = 0;
  for (const part of parts) {
    if (part.type === "year") {
      year = Number(part.value);
    } else if (part.type === "month") {
      month = Number(part.value);
    } else if (part.type === "day") {
      day = Number(part.value);
    }
  }

  return formatLocalDateParts({ year, month, day });
}

export function hostToday(timeZone: string, now: Date = new Date()): string {
  return hostLocalDate(now, timeZone);
}

export function addDaysToLocalDate(value: string, days: number): string {
  const date = dateFromLocalDate(value);
  date.setUTCDate(date.getUTCDate() + days);
  return formatLocalDateParts({
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
  });
}

export function bookingWindowDates(
  timeZone: string,
  now: Date = new Date(),
): string[] {
  const today = hostToday(timeZone, now);
  return Array.from({ length: BOOKING_WINDOW_DAYS }, (_, index) =>
    addDaysToLocalDate(today, index),
  );
}

export function formatHostDate(value: string): string {
  const date = dateFromLocalDate(value);
  const { year, month, day } = parseLocalDate(value);
  const monthName =
    new Intl.DateTimeFormat("ru-RU", {
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    })
      .formatToParts(date)
      .find((part) => part.type === "month")?.value ?? String(month);
  return `${day} ${monthName} ${year}`;
}

export function formatHostDateFromInstant(
  instant: string,
  timeZone: string,
): string {
  return formatHostDate(hostLocalDate(instant, timeZone));
}

export function formatHostWeekdayShort(value: string): string {
  return new Intl.DateTimeFormat("ru-RU", {
    weekday: "short",
    timeZone: "UTC",
  })
    .format(dateFromLocalDate(value))
    .toLocaleLowerCase("ru-RU");
}

export function formatHostDayMonth(value: string): string {
  const { day } = parseLocalDate(value);
  const monthName = new Intl.DateTimeFormat("ru-RU", {
    month: "short",
    timeZone: "UTC",
  }).format(dateFromLocalDate(value));
  return `${day} ${monthName}`;
}

export function formatHostTime(instant: string, timeZone: string): string {
  return new Intl.DateTimeFormat("ru-RU", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(instant));
}

export function formatUtcOffset(
  timeZone: string,
  instant: Date | string = new Date(),
): string {
  const date = typeof instant === "string" ? new Date(instant) : instant;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    timeZoneName: "longOffset",
  }).formatToParts(date);
  const zoneName =
    parts.find((part) => part.type === "timeZoneName")?.value ?? "GMT";

  if (zoneName === "GMT" || zoneName === "UTC") {
    return "UTC+0";
  }

  const match = /^GMT([+-])(\d{1,2})(?::(\d{2}))?$/.exec(zoneName);
  if (!match) {
    return "UTC+0";
  }

  const sign = match[1];
  const hours = Number(match[2]);
  const minutes = Number(match[3] ?? "0");

  if (hours === 0 && minutes === 0) {
    return "UTC+0";
  }

  return minutes === 0
    ? `UTC${sign}${hours}`
    : `UTC${sign}${hours}:${String(minutes).padStart(2, "0")}`;
}

export function hostTimezoneLabel(
  timeZone: string,
  instant: Date | string = new Date(),
): string {
  return `Время указано в часовом поясе Хоста: ${timeZone} (${formatUtcOffset(timeZone, instant)})`;
}
