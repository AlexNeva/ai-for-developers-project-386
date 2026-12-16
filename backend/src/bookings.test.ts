import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "./app";
import type { Clock } from "./clock";
import { defaultWorkingHours, type HostConfig } from "./config";

const tempDirs: string[] = [];
const SECRET = "s".repeat(32);
const authorized = { authorization: `Bearer ${SECRET}` };

const fixedClock: Clock = {
  now: () => new Date("2026-12-16T09:55:00.000Z"),
};

function createTestApp(
  options: {
    clock?: Clock;
    config?: Partial<HostConfig>;
    databasePath?: string;
    busyTimeoutMs?: number;
  } = {},
) {
  const dir = mkdtempSync(join(tmpdir(), "callme-bookings-test-"));
  tempDirs.push(dir);
  const databasePath = options.databasePath ?? join(dir, "callme.sqlite");
  const app = createApp({
    config: {
      timezone: "Europe/Moscow",
      workingHours: defaultWorkingHours(),
      secret: SECRET,
      ...options.config,
    },
    clock: options.clock ?? fixedClock,
    databasePath,
    busyTimeoutMs: options.busyTimeoutMs,
  });
  return { app, databasePath };
}

function request(
  app: ReturnType<typeof createApp>,
  path: string,
  init?: RequestInit,
) {
  return app.handle(new Request(`http://localhost${path}`, init));
}

async function createEventType(
  app: ReturnType<typeof createApp>,
  durationMinutes = 30,
  title = `Звонок ${durationMinutes} минут`,
) {
  const response = await request(app, "/api/event-types", {
    method: "POST",
    headers: { "content-type": "application/json", ...authorized },
    body: JSON.stringify({ title, durationMinutes }),
  });
  expect(response.status).toBe(201);
  return (await response.json()) as {
    id: string;
    title: string;
    description: string;
    durationMinutes: number;
  };
}

function postBooking(
  app: ReturnType<typeof createApp>,
  body: unknown,
  headers: Record<string, string> = {},
) {
  return request(app, "/api/bookings", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...headers,
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function parseError(body: unknown) {
  return body as {
    error: {
      code: string;
      message: string;
      details?: Array<{ field: string; message: string }>;
    };
  };
}

function last<T>(items: T[]): T | undefined {
  return items[items.length - 1];
}

function workingHours(
  overrides: Partial<
    Record<
      keyof HostConfig["workingHours"],
      Array<{ start: string; end: string }>
    >
  >,
) {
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

async function getSlots(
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

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("POST /api/bookings", () => {
  test("creates a booking with normalized guest fields and removes the slot from availability", async () => {
    const { app } = createTestApp();
    const eventType = await createEventType(app, 30);
    const startAt = "2026-12-17T06:00:00.000Z";

    const response = await postBooking(app, {
      eventTypeId: eventType.id,
      startAt,
      guestName: "  Иван Петров  ",
      guestEmail: "  IVAN@Example.COM  ",
    });

    expect(response.status).toBe(201);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toEqual({
      id: expect.stringMatching(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      ),
      eventTypeId: eventType.id,
      startAt,
      endAt: "2026-12-17T06:30:00.000Z",
      guestName: "Иван Петров",
      guestEmail: "ivan@example.com",
      guestNote: null,
      createdAt: "2026-12-16T09:55:00.000Z",
    });
    expect(body).not.toHaveProperty("status");

    const slots = await getSlots(
      app,
      eventType.id,
      "?from=2026-12-17&to=2026-12-17",
    );
    expect(slots.slots.map((slot) => slot.startAt)).not.toContain(startAt);
    expect(slots.slots.map((slot) => slot.startAt)).toContain(
      "2026-12-17T06:30:00.000Z",
    );
  });

  test("stores a non-empty guest note and accepts an empty note as null", async () => {
    const { app } = createTestApp();
    const eventType = await createEventType(app, 30);

    const withNote = await postBooking(app, {
      eventTypeId: eventType.id,
      startAt: "2026-12-17T06:00:00.000Z",
      guestName: "Иван",
      guestEmail: "ivan@example.com",
      guestNote: "Обсудить проект",
    });
    expect(withNote.status).toBe(201);
    expect(((await withNote.json()) as { guestNote: unknown }).guestNote).toBe(
      "Обсудить проект",
    );

    const withEmptyNote = await postBooking(app, {
      eventTypeId: eventType.id,
      startAt: "2026-12-17T06:30:00.000Z",
      guestName: "Иван",
      guestEmail: "ivan@example.com",
      guestNote: "",
    });
    expect(withEmptyNote.status).toBe(201);
    expect(
      ((await withEmptyNote.json()) as { guestNote: unknown }).guestNote,
    ).toBeNull();
  });

  test("accepts shortened UTC ISO timestamps and normalizes them in the response", async () => {
    const { app } = createTestApp();
    const eventType = await createEventType(app, 30);

    const response = await postBooking(app, {
      eventTypeId: eventType.id,
      startAt: "2026-12-17T06:00:00Z",
      guestName: "Иван",
      guestEmail: "ivan@example.com",
    });

    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({
      startAt: "2026-12-17T06:00:00.000Z",
      endAt: "2026-12-17T06:30:00.000Z",
    });
  });

  test("accepts boundary field lengths", async () => {
    const { app } = createTestApp();
    const eventType = await createEventType(app, 30);
    const longEmail = `${"a".repeat(64)}@${"b".repeat(185)}.com`;
    expect(longEmail).toHaveLength(254);

    const response = await postBooking(app, {
      eventTypeId: eventType.id,
      startAt: "2026-12-17T06:00:00.000Z",
      guestName: "a".repeat(120),
      guestEmail: longEmail,
      guestNote: "b".repeat(500),
    });

    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({
      guestName: "a".repeat(120),
      guestEmail: longEmail,
      guestNote: "b".repeat(500),
    });
  });
});

describe("POST /api/bookings validation", () => {
  const validBody = {
    eventTypeId: "",
    startAt: "2026-12-17T06:00:00.000Z",
    guestName: "Иван",
    guestEmail: "ivan@example.com",
  };

  test("returns 422 VALIDATION_ERROR with field details for missing or malformed fields", async () => {
    const { app } = createTestApp();
    const eventType = await createEventType(app, 30);
    const cases: Array<{ body: unknown; fields: string[]; raw?: boolean }> = [
      {
        body: { ...validBody, eventTypeId: eventType.id, guestName: undefined },
        fields: ["guestName"],
      },
      {
        body: {
          ...validBody,
          eventTypeId: eventType.id,
          guestEmail: undefined,
        },
        fields: ["guestEmail"],
      },
      {
        body: { ...validBody, eventTypeId: eventType.id, startAt: undefined },
        fields: ["startAt"],
      },
      {
        body: { ...validBody, eventTypeId: eventType.id, guestNote: 42 },
        fields: ["guestNote"],
      },
      { body: { ...validBody, guestName: "" }, fields: ["guestName"] },
      { body: { ...validBody, guestName: "   " }, fields: ["guestName"] },
      {
        body: { ...validBody, guestName: "a".repeat(121) },
        fields: ["guestName"],
      },
      {
        body: { ...validBody, guestEmail: "not-an-email" },
        fields: ["guestEmail"],
      },
      { body: { ...validBody, guestEmail: "a@b" }, fields: ["guestEmail"] },
      {
        body: { ...validBody, guestEmail: `${"a".repeat(250)}@b.com` },
        fields: ["guestEmail"],
      },
      {
        body: { ...validBody, guestNote: "a".repeat(501) },
        fields: ["guestNote"],
      },
      {
        body: { ...validBody, startAt: "2026-12-17 06:00" },
        fields: ["startAt"],
      },
      {
        body: { ...validBody, startAt: "2026-02-30T06:00:00.000Z" },
        fields: ["startAt"],
      },
      {
        body: { ...validBody, startAt: "2026-12-17T06:00:00+03:00" },
        fields: ["startAt"],
      },
      { body: "not json", fields: ["body"], raw: true },
      { body: "[]", fields: [], raw: true },
    ];

    for (const testCase of cases) {
      const requestBody = testCase.raw
        ? testCase.body
        : {
            ...(testCase.body as Record<string, unknown>),
            eventTypeId: eventType.id,
          };
      const response = await postBooking(app, requestBody);
      expect(response.status).toBe(422);
      const body = parseError(await response.json());
      expect(body.error.code).toBe("VALIDATION_ERROR");
      expect(body.error.message.length).toBeGreaterThan(0);
      expect(body.error.details?.length ?? 0).toBeGreaterThan(0);
      if (testCase.fields.length > 0) {
        expect(body.error.details?.map((detail) => detail.field)).toEqual(
          expect.arrayContaining(testCase.fields),
        );
      }
      for (const detail of body.error.details ?? []) {
        expect(detail.message.length).toBeGreaterThan(0);
      }
    }

    const slots = await getSlots(
      app,
      eventType.id,
      "?from=2026-12-17&to=2026-12-17",
    );
    expect(slots.slots.map((slot) => slot.startAt)).toContain(
      "2026-12-17T06:00:00.000Z",
    );
  });

  test("applies validation before event type existence and slot validity", async () => {
    const { app } = createTestApp();

    const malformed = await postBooking(app, {
      eventTypeId: "unknown-id",
      startAt: "not-a-date",
      guestName: "Иван",
      guestEmail: "ivan@example.com",
    });
    expect(malformed.status).toBe(422);
    expect(parseError(await malformed.json()).error.code).toBe(
      "VALIDATION_ERROR",
    );

    const unknownType = await postBooking(app, {
      eventTypeId: "unknown-id",
      startAt: "2026-12-17T06:00:00.000Z",
      guestName: "Иван",
      guestEmail: "ivan@example.com",
    });
    expect(unknownType.status).toBe(404);
    expect(parseError(await unknownType.json()).error.code).toBe(
      "EVENT_TYPE_NOT_FOUND",
    );

    const eventType = await createEventType(app, 30);
    const unknownWithInvalidSlot = await postBooking(app, {
      eventTypeId: "unknown-id",
      startAt: "2026-12-17T06:05:00.000Z",
      guestName: "Иван",
      guestEmail: "ivan@example.com",
    });
    expect(unknownWithInvalidSlot.status).toBe(404);
    expect(parseError(await unknownWithInvalidSlot.json()).error.code).toBe(
      "EVENT_TYPE_NOT_FOUND",
    );

    const invalidSlot = await postBooking(app, {
      eventTypeId: eventType.id,
      startAt: "2026-12-17T06:05:00.000Z",
      guestName: "Иван",
      guestEmail: "ivan@example.com",
    });
    expect(invalidSlot.status).toBe(422);
    expect(parseError(await invalidSlot.json()).error.code).toBe(
      "SLOT_INVALID",
    );
  });
});

describe("POST /api/bookings slot validity", () => {
  test("rejects off-grid, off-hours, weekend and out-of-window starts with SLOT_INVALID", async () => {
    const { app } = createTestApp();
    const eventType = await createEventType(app, 30);
    const invalidStarts = [
      "2026-12-17T06:05:00.000Z",
      "2026-12-17T06:00:30.000Z",
      "2026-12-17T05:45:00.000Z",
      "2026-12-17T15:15:00.000Z",
      "2026-12-19T06:00:00.000Z",
      "2026-12-30T06:00:00.000Z",
    ];

    for (const startAt of invalidStarts) {
      const response = await postBooking(app, {
        eventTypeId: eventType.id,
        startAt,
        guestName: "Иван",
        guestEmail: "ivan@example.com",
      });
      expect(response.status).toBe(422);
      const body = parseError(await response.json());
      expect(body.error.code).toBe("SLOT_INVALID");
      expect(body.error).not.toHaveProperty("details");
    }

    const slots = await getSlots(
      app,
      eventType.id,
      "?from=2026-12-17&to=2026-12-17",
    );
    expect(last(slots.slots)?.startAt).toBe("2026-12-17T14:30:00.000Z");
  });

  test("rejects starts at or before now and accepts strictly future starts", async () => {
    const clock: Clock = {
      now: () => new Date("2026-12-16T10:00:00.000Z"),
    };
    const { app } = createTestApp({ clock });
    const eventType = await createEventType(app, 30);

    for (const startAt of [
      "2026-12-16T10:00:00.000Z",
      "2026-12-16T09:45:00.000Z",
    ]) {
      const response = await postBooking(app, {
        eventTypeId: eventType.id,
        startAt,
        guestName: "Иван",
        guestEmail: "ivan@example.com",
      });
      expect(response.status).toBe(422);
      expect(parseError(await response.json()).error.code).toBe("SLOT_INVALID");
    }

    const future = await postBooking(app, {
      eventTypeId: eventType.id,
      startAt: "2026-12-16T10:15:00.000Z",
      guestName: "Иван",
      guestEmail: "ivan@example.com",
    });
    expect(future.status).toBe(201);
  });

  test("rejects slots that do not fit the duration or cross a break", async () => {
    const { app } = createTestApp({
      config: {
        workingHours: workingHours({
          thursday: [
            { start: "09:00", end: "13:00" },
            { start: "14:00", end: "18:00" },
          ],
        }),
      },
    });
    const longType = await createEventType(app, 60);
    const failing = await postBooking(app, {
      eventTypeId: longType.id,
      startAt: "2026-12-17T09:30:00.000Z",
      guestName: "Иван",
      guestEmail: "ivan@example.com",
    });
    expect(failing.status).toBe(422);
    expect(parseError(await failing.json()).error.code).toBe("SLOT_INVALID");

    const afterBreakStarts = [
      "2026-12-17T11:00:00.000Z",
      "2026-12-17T14:00:00.000Z",
    ];
    for (const startAt of afterBreakStarts) {
      const response = await postBooking(app, {
        eventTypeId: longType.id,
        startAt,
        guestName: "Иван",
        guestEmail: "ivan@example.com",
      });
      expect(response.status).toBe(201);
    }

    const tooLate = await postBooking(app, {
      eventTypeId: longType.id,
      startAt: "2026-12-17T14:15:00.000Z",
      guestName: "Иван",
      guestEmail: "ivan@example.com",
    });
    expect(tooLate.status).toBe(422);
    expect(parseError(await tooLate.json()).error.code).toBe("SLOT_INVALID");
  });
});

describe("POST /api/bookings conflicts and atomicity", () => {
  test("allows adjacent bookings and rejects overlapping bookings across event types", async () => {
    const { app } = createTestApp();
    const shortType = await createEventType(app, 30);
    const longType = await createEventType(app, 60);
    const guest = {
      guestName: "Иван",
      guestEmail: "ivan@example.com",
    };

    const first = await postBooking(app, {
      ...guest,
      eventTypeId: shortType.id,
      startAt: "2026-12-17T06:00:00.000Z",
    });
    expect(first.status).toBe(201);

    const adjacent = await postBooking(app, {
      ...guest,
      eventTypeId: shortType.id,
      startAt: "2026-12-17T06:30:00.000Z",
    });
    expect(adjacent.status).toBe(201);

    const overlapping = await postBooking(app, {
      ...guest,
      eventTypeId: longType.id,
      startAt: "2026-12-17T06:15:00.000Z",
    });
    expect(overlapping.status).toBe(409);
    const overlapBody = parseError(await overlapping.json());
    expect(overlapBody).toEqual({
      error: {
        code: "SLOT_CONFLICT",
        message: "Это время уже занято. Выберите другой слот.",
      },
    });

    const repeat = await postBooking(app, {
      ...guest,
      eventTypeId: shortType.id,
      startAt: "2026-12-17T06:00:00.000Z",
    });
    expect(repeat.status).toBe(409);
    expect(await repeat.json()).toEqual({
      error: {
        code: "SLOT_CONFLICT",
        message: "Это время уже занято. Выберите другой слот.",
      },
    });
  });

  test("concurrent requests on one app produce one 201 and one 409", async () => {
    const { app } = createTestApp();
    const eventType = await createEventType(app, 30);
    const body = {
      eventTypeId: eventType.id,
      startAt: "2026-12-17T06:00:00.000Z",
      guestName: "Иван",
      guestEmail: "ivan@example.com",
    };

    const responses = await Promise.all([
      postBooking(app, body),
      postBooking(app, body),
    ]);
    const statuses = responses.map((response) => response.status).sort();
    expect(statuses).toEqual([201, 409]);

    const conflict = responses.find((response) => response.status === 409);
    expect(await conflict?.json()).toEqual({
      error: {
        code: "SLOT_CONFLICT",
        message: "Это время уже занято. Выберите другой слот.",
      },
    });

    const slots = await getSlots(
      app,
      eventType.id,
      "?from=2026-12-17&to=2026-12-17",
    );
    expect(slots.slots.map((slot) => slot.startAt)).not.toContain(
      "2026-12-17T06:00:00.000Z",
    );
  });

  test("concurrent requests across two app instances on one database file produce one 201 and one 409", async () => {
    const first = createTestApp();
    const second = createTestApp({ databasePath: first.databasePath });
    const eventType = await createEventType(first.app, 30);
    const body = {
      eventTypeId: eventType.id,
      startAt: "2026-12-17T06:00:00.000Z",
      guestName: "Иван",
      guestEmail: "ivan@example.com",
    };

    const responses = await Promise.all([
      postBooking(first.app, body),
      postBooking(second.app, body),
    ]);
    expect(responses.map((response) => response.status).sort()).toEqual([
      201, 409,
    ]);
    const conflict = responses.find((response) => response.status === 409);
    expect(await conflict?.json()).toEqual({
      error: {
        code: "SLOT_CONFLICT",
        message: "Это время уже занято. Выберите другой слот.",
      },
    });
  });

  test("maps SQLITE_BUSY to 503 STORAGE_BUSY without inserting a booking", async () => {
    const { app, databasePath } = createTestApp({ busyTimeoutMs: 25 });
    const eventType = await createEventType(app, 30);
    const body = {
      eventTypeId: eventType.id,
      startAt: "2026-12-17T06:00:00.000Z",
      guestName: "Иван",
      guestEmail: "ivan@example.com",
    };

    const locker = new Database(databasePath);
    try {
      locker.run("BEGIN IMMEDIATE");
      const response = await postBooking(app, body);
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({
        error: {
          code: "STORAGE_BUSY",
          message: "Сервис временно недоступен. Попробуйте ещё раз.",
        },
      });
      locker.run("ROLLBACK");
    } finally {
      locker.close();
    }

    const retry = await postBooking(app, body);
    expect(retry.status).toBe(201);
  });

  test("exposes createBooking as a public Bookings operation in OpenAPI", async () => {
    const { app } = createTestApp();
    const response = await request(app, "/openapi/json");
    expect(response.status).toBe(200);
    const spec = (await response.json()) as {
      paths: Record<
        string,
        Record<
          string,
          {
            operationId?: string;
            tags?: string[];
            security?: unknown;
            requestBody?: {
              content?: Record<
                string,
                {
                  schema?: {
                    required?: string[];
                    properties?: Record<string, unknown>;
                  };
                }
              >;
            };
            responses?: Record<
              string,
              {
                content?: Record<
                  string,
                  {
                    schema?: {
                      properties?: Record<string, { type?: unknown }>;
                    };
                  }
                >;
              }
            >;
          }
        >
      >;
    };

    const operation = spec.paths["/api/bookings"]?.post;
    expect(operation).toBeDefined();
    expect(operation?.operationId).toBe("createBooking");
    expect(operation?.tags).toEqual(["Bookings"]);
    expect(operation?.security).toBeUndefined();

    const requestSchema =
      operation?.requestBody?.content?.["application/json"]?.schema;
    expect(requestSchema?.required?.sort()).toEqual(
      ["eventTypeId", "guestEmail", "guestName", "startAt"].sort(),
    );
    expect(Object.keys(requestSchema?.properties ?? {}).sort()).toEqual(
      ["eventTypeId", "guestEmail", "guestName", "guestNote", "startAt"].sort(),
    );

    expect(Object.keys(operation?.responses ?? {}).sort()).toEqual(
      ["201", "404", "409", "422", "503"].sort(),
    );
    const responseSchema =
      operation?.responses?.["201"]?.content?.["application/json"]?.schema;
    expect(Object.keys(responseSchema?.properties ?? {}).sort()).toEqual(
      [
        "createdAt",
        "endAt",
        "eventTypeId",
        "guestEmail",
        "guestName",
        "guestNote",
        "id",
        "startAt",
      ].sort(),
    );
    expect(responseSchema?.properties?.guestNote?.type).toEqual([
      "string",
      "null",
    ]);
  });

  test("database trigger aborts overlapping inserts that bypass the application", async () => {
    const { app, databasePath } = createTestApp();
    // The trigger is the last line of defence if an insert bypasses app checks.
    const eventType = await createEventType(app, 30);
    const response = await postBooking(app, {
      eventTypeId: eventType.id,
      startAt: "2026-12-17T06:00:00.000Z",
      guestName: "Иван",
      guestEmail: "ivan@example.com",
    });
    expect(response.status).toBe(201);

    const db = new Database(databasePath);
    try {
      let caught: unknown;
      try {
        db.run(
          `INSERT INTO bookings (id, event_type_id, start_at, end_at, guest_name, guest_email, guest_note, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            crypto.randomUUID(),
            eventType.id,
            "2026-12-17T06:15:00.000Z",
            "2026-12-17T06:45:00.000Z",
            "Другой",
            "other@example.com",
            null,
            "2026-12-16T09:55:00.000Z",
          ],
        );
      } catch (error) {
        caught = error;
      }

      expect(caught).toBeDefined();
      expect(String(caught)).toContain("BOOKING_OVERLAP");
      const error = caught as { code?: string; errno?: number };
      expect(
        error.code === "SQLITE_CONSTRAINT_TRIGGER" ||
          error.errno === 1811 ||
          String(caught).includes("BOOKING_OVERLAP"),
      ).toBe(true);

      const count = db
        .query("SELECT COUNT(*) AS count FROM bookings")
        .get() as { count: number };
      expect(count.count).toBe(1);
    } finally {
      db.close();
    }
  });
});
