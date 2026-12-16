import type { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import type { Clock } from "./clock";
import { AppError, type ErrorDetail, FIXED_ERROR_MESSAGES } from "./errors";

export interface Booking {
  id: string;
  eventTypeId: string;
  startAt: string;
  endAt: string;
  guestName: string;
  guestEmail: string;
  guestNote: string | null;
  createdAt: string;
}

export interface CreateBookingRequestBody {
  eventTypeId: string;
  startAt: string;
  guestName: string;
  guestEmail: string;
  guestNote?: string;
}

export interface CreateBookingInput {
  eventTypeId: string;
  startAtMs: number;
  guestName: string;
  guestEmail: string;
  guestNote: string | null;
}

export type CreateBookingValidation =
  | { ok: true; value: CreateBookingInput }
  | { ok: false; details: ErrorDetail[] };

const MAX_GUEST_NAME_LENGTH = 120;
const MAX_GUEST_EMAIL_LENGTH = 254;
const MAX_GUEST_NOTE_LENGTH = 500;

const UTC_ISO_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?Z$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function parseUtcIsoMs(value: string): number | null {
  const match = UTC_ISO_PATTERN.exec(value);
  if (!match) {
    return null;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const fraction = match[7] ?? "";
  const millisecond = Number(`${fraction}000`.slice(0, 3));

  if (
    year < 1 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59 ||
    second < 0 ||
    second > 59
  ) {
    return null;
  }

  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(hour, minute, second, millisecond);

  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day ||
    date.getUTCHours() !== hour ||
    date.getUTCMinutes() !== minute ||
    date.getUTCSeconds() !== second ||
    date.getUTCMilliseconds() !== millisecond
  ) {
    return null;
  }

  return date.getTime();
}

function isValidEmail(email: string): boolean {
  if (email.length === 0 || email.length > MAX_GUEST_EMAIL_LENGTH) {
    return false;
  }
  if (!EMAIL_PATTERN.test(email)) {
    return false;
  }

  const [localPart = "", domain = ""] = email.split("@");
  if (localPart.length === 0 || domain.length === 0) {
    return false;
  }
  if (
    localPart.startsWith(".") ||
    localPart.endsWith(".") ||
    localPart.includes("..") ||
    domain.startsWith(".") ||
    domain.endsWith(".") ||
    domain.includes("..")
  ) {
    return false;
  }

  return true;
}

export function validateCreateBookingInput(
  input: CreateBookingRequestBody,
): CreateBookingValidation {
  const details: ErrorDetail[] = [];

  let startAtMs: number | null = null;
  if (typeof input.startAt !== "string") {
    details.push({
      field: "startAt",
      message: "Укажите дату и время в формате ISO 8601 UTC.",
    });
  } else {
    startAtMs = parseUtcIsoMs(input.startAt);
    if (startAtMs === null) {
      details.push({
        field: "startAt",
        message: "Укажите дату и время в формате ISO 8601 UTC.",
      });
    }
  }

  const guestName =
    typeof input.guestName === "string" ? input.guestName.trim() : "";
  if (guestName.length < 1 || guestName.length > MAX_GUEST_NAME_LENGTH) {
    details.push({
      field: "guestName",
      message: `Имя должно содержать от 1 до ${MAX_GUEST_NAME_LENGTH} символов.`,
    });
  }

  const guestEmail =
    typeof input.guestEmail === "string"
      ? input.guestEmail.trim().toLowerCase()
      : "";
  if (!isValidEmail(guestEmail)) {
    details.push({
      field: "guestEmail",
      message: `Укажите корректный email длиной до ${MAX_GUEST_EMAIL_LENGTH} символов.`,
    });
  }

  let guestNote: string | null = null;
  if (input.guestNote !== undefined) {
    if (typeof input.guestNote !== "string") {
      details.push({
        field: "guestNote",
        message: `Заметка должна быть строкой длиной до ${MAX_GUEST_NOTE_LENGTH} символов.`,
      });
    } else if (input.guestNote.length > MAX_GUEST_NOTE_LENGTH) {
      details.push({
        field: "guestNote",
        message: `Заметка должна содержать не более ${MAX_GUEST_NOTE_LENGTH} символов.`,
      });
    } else if (input.guestNote.trim().length === 0) {
      guestNote = null;
    } else {
      guestNote = input.guestNote;
    }
  }

  if (details.length > 0 || startAtMs === null) {
    return { ok: false, details };
  }

  return {
    ok: true,
    value: {
      eventTypeId: input.eventTypeId,
      startAtMs,
      guestName,
      guestEmail,
      guestNote,
    },
  };
}

function sqliteErrorInfo(error: unknown): {
  code: string | null;
  errno: number | null;
  message: string;
} {
  if (typeof error !== "object" || error === null) {
    return { code: null, errno: null, message: String(error) };
  }

  const { code, errno, message } = error as {
    code?: unknown;
    errno?: unknown;
    message?: unknown;
  };

  return {
    code: typeof code === "string" ? code : null,
    errno: typeof errno === "number" ? errno : null,
    message: typeof message === "string" ? message : "",
  };
}

export function isStorageBusyError(error: unknown): boolean {
  const { code, errno, message } = sqliteErrorInfo(error);
  return (
    code === "SQLITE_BUSY" ||
    code === "SQLITE_BUSY_SNAPSHOT" ||
    errno === 5 ||
    errno === 517 ||
    message.includes("SQLITE_BUSY") ||
    message.includes("database is locked")
  );
}

function isBookingOverlapError(error: unknown): boolean {
  const { code, errno, message } = sqliteErrorInfo(error);
  return (
    code === "SQLITE_CONSTRAINT_TRIGGER" ||
    errno === 1811 ||
    message.includes("BOOKING_OVERLAP")
  );
}

export function insertBooking(
  db: Database,
  clock: Clock,
  input: CreateBookingInput & { durationMinutes: number },
): Booking {
  const startAt = new Date(input.startAtMs).toISOString();
  const endAt = new Date(
    input.startAtMs + input.durationMinutes * 60_000,
  ).toISOString();
  const booking: Booking = {
    id: randomUUID(),
    eventTypeId: input.eventTypeId,
    startAt,
    endAt,
    guestName: input.guestName,
    guestEmail: input.guestEmail,
    guestNote: input.guestNote,
    createdAt: clock.now().toISOString(),
  };

  const insert = db.transaction(() => {
    const overlap = db
      .query(
        `SELECT 1 AS found
           FROM bookings
          WHERE start_at < ?
            AND end_at > ?
          LIMIT 1`,
      )
      .get(booking.endAt, booking.startAt) as { found: number } | null;

    if (overlap) {
      throw new AppError(
        409,
        "SLOT_CONFLICT",
        FIXED_ERROR_MESSAGES.SLOT_CONFLICT,
      );
    }

    db.run(
      `INSERT INTO bookings
         (id, event_type_id, start_at, end_at, guest_name, guest_email, guest_note, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        booking.id,
        booking.eventTypeId,
        booking.startAt,
        booking.endAt,
        booking.guestName,
        booking.guestEmail,
        booking.guestNote,
        booking.createdAt,
      ],
    );
  });

  try {
    insert.immediate();
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }
    if (isStorageBusyError(error)) {
      throw new AppError(
        503,
        "STORAGE_BUSY",
        FIXED_ERROR_MESSAGES.STORAGE_BUSY,
      );
    }
    if (isBookingOverlapError(error)) {
      throw new AppError(
        409,
        "SLOT_CONFLICT",
        FIXED_ERROR_MESSAGES.SLOT_CONFLICT,
      );
    }
    throw error;
  }

  return booking;
}

export function listUpcomingBookings(db: Database, clock: Clock): Booking[] {
  const now = clock.now().toISOString();
  try {
    return db
      .query(
        `SELECT id,
                event_type_id AS eventTypeId,
                start_at AS startAt,
                end_at AS endAt,
                guest_name AS guestName,
                guest_email AS guestEmail,
                guest_note AS guestNote,
                created_at AS createdAt
           FROM bookings
          WHERE start_at > ?
          ORDER BY start_at ASC, id ASC`,
      )
      .all(now) as Booking[];
  } catch (error) {
    if (isStorageBusyError(error)) {
      throw new AppError(
        503,
        "STORAGE_BUSY",
        FIXED_ERROR_MESSAGES.STORAGE_BUSY,
      );
    }
    throw error;
  }
}
