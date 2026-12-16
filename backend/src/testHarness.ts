import { Database } from "bun:sqlite";
import { expect } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "./app";
import type { Clock } from "./clock";
import {
  defaultWorkingHours,
  type HostConfig,
  type WorkingHours,
  type WorkingInterval,
} from "./config";
import type { createStaticFiles } from "./staticFiles";

export type TestApp = ReturnType<typeof createApp>;

export const TEST_SECRET = "s".repeat(32);
export const authorizedHeaders = {
  authorization: `Bearer ${TEST_SECRET}`,
};
export const fixedClock: Clock = {
  now: () => new Date("2026-12-16T09:55:00.000Z"),
};

const tempDirs: string[] = [];

export function cleanupTempDirs(): void {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function createMutableClock(initial: string) {
  let current = new Date(initial);
  const clock: Clock = { now: () => new Date(current) };
  return {
    clock,
    set(iso: string) {
      current = new Date(iso);
    },
    advance(ms: number) {
      current = new Date(current.getTime() + ms);
    },
  };
}

export interface TestAppOptions {
  clock?: Clock;
  config?: Partial<HostConfig>;
  databasePath?: string;
  busyTimeoutMs?: number;
  staticFiles?: ReturnType<typeof createStaticFiles>;
}

export function createTestApp(options: TestAppOptions = {}) {
  const dir = mkdtempSync(join(tmpdir(), "callme-test-"));
  tempDirs.push(dir);
  const databasePath = options.databasePath ?? join(dir, "callme.sqlite");
  const app = createApp({
    config: {
      timezone: "Europe/Moscow",
      workingHours: defaultWorkingHours(),
      secret: TEST_SECRET,
      ...options.config,
    },
    clock: options.clock ?? fixedClock,
    databasePath,
    busyTimeoutMs: options.busyTimeoutMs,
    staticFiles: options.staticFiles,
  });
  return { app, databasePath };
}

export function request(
  app: ReturnType<typeof createApp>,
  path: string,
  init?: RequestInit,
) {
  return app.handle(new Request(`http://localhost${path}`, init));
}

export function postJson(
  app: ReturnType<typeof createApp>,
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
) {
  return request(app, path, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...headers,
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

export async function createEventType(
  app: ReturnType<typeof createApp>,
  durationMinutes = 30,
  title = `Звонок ${durationMinutes} минут`,
) {
  const response = await postJson(
    app,
    "/api/event-types",
    { title, durationMinutes },
    authorizedHeaders,
  );
  expect(response.status).toBe(201);
  return (await response.json()) as {
    id: string;
    title: string;
    description: string;
    durationMinutes: number;
  };
}

export async function getSlots(
  app: ReturnType<typeof createApp>,
  eventTypeId: string,
  query = "",
) {
  const response = await request(
    app,
    `/api/event-types/${eventTypeId}/slots${query}`,
  );
  expect(response.status).toBe(200);
  return (await response.json()) as {
    timezone: string;
    slots: Array<{ startAt: string; endAt: string }>;
  };
}

export function seedBooking(
  databasePath: string,
  options: {
    id?: string;
    eventTypeId: string;
    startAt: string;
    endAt: string;
  },
): void {
  const db = new Database(databasePath);
  try {
    db.run(
      `INSERT INTO bookings (id, event_type_id, start_at, end_at, guest_name, guest_email, guest_note, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        options.id ?? crypto.randomUUID(),
        options.eventTypeId,
        options.startAt,
        options.endAt,
        "Гость",
        "guest@example.com",
        null,
        "2026-12-16T09:00:00.000Z",
      ],
    );
  } finally {
    db.close();
  }
}

export function workingHours(
  overrides: Partial<Record<keyof WorkingHours, WorkingInterval[]>>,
): WorkingHours {
  return {
    monday: [],
    tuesday: [],
    wednesday: [],
    thursday: [],
    friday: [],
    saturday: [],
    sunday: [],
    ...overrides,
  };
}

export function parseError(body: unknown) {
  return body as {
    error: {
      code: string;
      message: string;
      details?: Array<{ field: string; message: string }>;
    };
  };
}
