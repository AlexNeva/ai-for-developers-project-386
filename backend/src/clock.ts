export interface Clock {
  now(): Date;
}

export const systemClock: Clock = {
  now: () => new Date(),
};

export interface HostLocalDateParts {
  year: number;
  month: number;
  day: number;
}

export function hostLocalDateParts(
  instant: Date,
  timeZone: string,
): HostLocalDateParts {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });

  let year = 0;
  let month = 0;
  let day = 0;

  for (const part of formatter.formatToParts(instant)) {
    if (part.type === "year") {
      year = Number(part.value);
    } else if (part.type === "month") {
      month = Number(part.value);
    } else if (part.type === "day") {
      day = Number(part.value);
    }
  }

  return { year, month, day };
}

export function hostLocalDate(instant: Date, timeZone: string): string {
  const { year, month, day } = hostLocalDateParts(instant, timeZone);
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function hostToday(clock: Clock, timeZone: string): string {
  return hostLocalDate(clock.now(), timeZone);
}
