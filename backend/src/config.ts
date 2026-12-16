export const WEEKDAYS = [
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
] as const;

export type Weekday = (typeof WEEKDAYS)[number];

export interface WorkingInterval {
  start: string;
  end: string;
}

export type WorkingHours = Record<Weekday, WorkingInterval[]>;

export interface HostConfig {
  timezone: string;
  workingHours: WorkingHours;
  secret: string;
}

export interface LoadedConfig {
  config: HostConfig;
  databasePath: string;
  port: number;
}

const WEEKDAY_SET = new Set<string>(WEEKDAYS);
const HH_MM_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const MIN_SECRET_LENGTH = 32;
const DEFAULT_DATABASE_PATH = "data/callme.sqlite";
const DEFAULT_PORT = 3000;

export class ConfigError extends Error {
  readonly field: string;
  readonly reason: string;

  constructor(field: string, reason: string) {
    super(`Invalid configuration for ${field}: ${reason}`);
    this.name = "ConfigError";
    this.field = field;
    this.reason = reason;
  }
}

function buildWorkingHours(
  intervalsFor: (weekday: Weekday) => WorkingInterval[],
): WorkingHours {
  const workingHours = {} as WorkingHours;
  for (const weekday of WEEKDAYS) {
    workingHours[weekday] = intervalsFor(weekday);
  }
  return workingHours;
}

export function defaultWorkingHours(): WorkingHours {
  return buildWorkingHours((weekday) =>
    weekday === "saturday" || weekday === "sunday"
      ? []
      : [{ start: "09:00", end: "18:00" }],
  );
}

function emptyWorkingHours(): WorkingHours {
  return buildWorkingHours(() => []);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseTimeZone(raw: string): string {
  if (raw.trim().length === 0) {
    throw new ConfigError("HOST_TIMEZONE", "must be a valid IANA time zone");
  }

  try {
    new Intl.DateTimeFormat("en-US", { timeZone: raw });
  } catch {
    throw new ConfigError(
      "HOST_TIMEZONE",
      `"${raw}" is not a valid IANA time zone`,
    );
  }

  return raw;
}

function parseInterval(value: unknown, context: string): WorkingInterval {
  if (!isPlainObject(value)) {
    throw new ConfigError(
      "HOST_WORKING_HOURS",
      `${context} must be an object with start and end`,
    );
  }

  const { start, end } = value;
  if (typeof start !== "string" || !HH_MM_PATTERN.test(start)) {
    throw new ConfigError(
      "HOST_WORKING_HOURS",
      `${context}.start must use HH:MM format`,
    );
  }
  if (typeof end !== "string" || !HH_MM_PATTERN.test(end)) {
    throw new ConfigError(
      "HOST_WORKING_HOURS",
      `${context}.end must use HH:MM format`,
    );
  }
  if (start >= end) {
    throw new ConfigError(
      "HOST_WORKING_HOURS",
      `${context} must have start < end`,
    );
  }

  return { start, end };
}

function parseWorkingHours(raw: string): WorkingHours {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ConfigError("HOST_WORKING_HOURS", "must be valid JSON");
  }

  if (!isPlainObject(parsed)) {
    throw new ConfigError("HOST_WORKING_HOURS", "must be a JSON object");
  }

  const workingHours = emptyWorkingHours();
  let intervalCount = 0;

  for (const [day, value] of Object.entries(parsed)) {
    if (!WEEKDAY_SET.has(day)) {
      throw new ConfigError("HOST_WORKING_HOURS", `unknown weekday "${day}"`);
    }
    if (!Array.isArray(value)) {
      throw new ConfigError(
        "HOST_WORKING_HOURS",
        `${day} must be an array of intervals`,
      );
    }

    const intervals = value.map((item, index) =>
      parseInterval(item, `${day}[${index}]`),
    );
    intervals.sort(
      (a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end),
    );

    for (let index = 1; index < intervals.length; index += 1) {
      const previous = intervals[index - 1];
      const current = intervals[index];
      if (previous && current && current.start < previous.end) {
        throw new ConfigError(
          "HOST_WORKING_HOURS",
          `intervals overlap on ${day}`,
        );
      }
    }

    workingHours[day as Weekday] = intervals;
    intervalCount += intervals.length;
  }

  if (intervalCount === 0) {
    throw new ConfigError(
      "HOST_WORKING_HOURS",
      "must contain at least one working interval",
    );
  }

  return workingHours;
}

function parsePort(raw: string | undefined): number {
  if (raw === undefined) {
    return DEFAULT_PORT;
  }
  if (!/^\d+$/.test(raw)) {
    throw new ConfigError("PORT", "must be an integer between 1 and 65535");
  }
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new ConfigError("PORT", "must be an integer between 1 and 65535");
  }
  return port;
}

export function loadConfig(
  env: Record<string, string | undefined>,
): LoadedConfig {
  const timezone = parseTimeZone(env.HOST_TIMEZONE ?? "UTC");

  const workingHours =
    env.HOST_WORKING_HOURS === undefined
      ? defaultWorkingHours()
      : parseWorkingHours(env.HOST_WORKING_HOURS);

  const secret = env.HOST_SECRET;
  if (secret === undefined) {
    throw new ConfigError("HOST_SECRET", "is required");
  }
  if (secret.length < MIN_SECRET_LENGTH) {
    throw new ConfigError(
      "HOST_SECRET",
      `must be at least ${MIN_SECRET_LENGTH} characters long`,
    );
  }

  const databasePath = env.DATABASE_PATH ?? DEFAULT_DATABASE_PATH;
  if (databasePath.trim().length === 0) {
    throw new ConfigError("DATABASE_PATH", "must not be empty");
  }

  return {
    config: { timezone, workingHours, secret },
    databasePath,
    port: parsePort(env.PORT),
  };
}
