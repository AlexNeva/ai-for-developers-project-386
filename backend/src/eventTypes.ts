import type { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import type { Clock } from "./clock";
import type { ErrorDetail } from "./errors";

export interface EventType {
  id: string;
  title: string;
  description: string;
  durationMinutes: number;
}

export interface CreateEventTypeInput {
  title: string;
  description?: string;
  durationMinutes: number;
}

const MAX_TITLE_LENGTH = 120;
const MAX_DESCRIPTION_LENGTH = 1000;
const MIN_DURATION_MINUTES = 15;
const MAX_DURATION_MINUTES = 240;
const DURATION_STEP_MINUTES = 15;

export type ValidationResult =
  | { ok: true; value: Required<CreateEventTypeInput> }
  | { ok: false; details: ErrorDetail[] };

export function validateCreateEventTypeInput(
  input: CreateEventTypeInput,
): ValidationResult {
  const details: ErrorDetail[] = [];

  const title = typeof input.title === "string" ? input.title.trim() : "";
  if (title.length < 1 || title.length > MAX_TITLE_LENGTH) {
    details.push({
      field: "title",
      message: `Название должно содержать от 1 до ${MAX_TITLE_LENGTH} символов.`,
    });
  }

  const description = input.description ?? "";
  if (
    typeof description !== "string" ||
    description.length > MAX_DESCRIPTION_LENGTH
  ) {
    details.push({
      field: "description",
      message: `Описание должно содержать не более ${MAX_DESCRIPTION_LENGTH} символов.`,
    });
  }

  const { durationMinutes } = input;
  if (
    typeof durationMinutes !== "number" ||
    !Number.isInteger(durationMinutes) ||
    durationMinutes < MIN_DURATION_MINUTES ||
    durationMinutes > MAX_DURATION_MINUTES ||
    durationMinutes % DURATION_STEP_MINUTES !== 0
  ) {
    details.push({
      field: "durationMinutes",
      message: `Длительность должна быть целым числом от ${MIN_DURATION_MINUTES} до ${MAX_DURATION_MINUTES}, кратным ${DURATION_STEP_MINUTES}.`,
    });
  }

  if (details.length > 0) {
    return { ok: false, details };
  }

  return {
    ok: true,
    value: {
      title,
      description,
      durationMinutes: input.durationMinutes,
    },
  };
}

export function insertEventType(
  db: Database,
  clock: Clock,
  input: Required<CreateEventTypeInput>,
): EventType {
  const eventType: EventType = {
    id: randomUUID(),
    title: input.title,
    description: input.description,
    durationMinutes: input.durationMinutes,
  };

  db.run(
    `INSERT INTO event_types (id, title, description, duration_minutes, created_at)
     VALUES (?, ?, ?, ?, ?)`,
    [
      eventType.id,
      eventType.title,
      eventType.description,
      eventType.durationMinutes,
      clock.now().toISOString(),
    ],
  );

  return eventType;
}

interface EventTypeRow {
  id: string;
  title: string;
  description: string;
  durationMinutes: number;
}

export function listEventTypes(db: Database): EventType[] {
  return db
    .query(
      `SELECT id, title, description, duration_minutes AS durationMinutes
         FROM event_types
        ORDER BY created_at ASC, id ASC`,
    )
    .all() as EventTypeRow[];
}

export function findEventType(db: Database, id: string): EventType | null {
  const row = db
    .query(
      `SELECT id, title, description, duration_minutes AS durationMinutes
         FROM event_types
        WHERE id = ?`,
    )
    .get(id) as EventTypeRow | null;

  return row ?? null;
}
