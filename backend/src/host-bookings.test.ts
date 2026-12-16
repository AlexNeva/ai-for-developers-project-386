import type { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { listUpcomingBookings } from "./bookings";
import {
  authorizedHeaders as authorized,
  cleanupTempDirs,
  createEventType,
  createMutableClock,
  createTestApp,
  postJson,
  request,
  TEST_SECRET as SECRET,
  type TestApp,
} from "./testHarness";

async function createBooking(
  app: TestApp,
  input: {
    eventTypeId: string;
    startAt: string;
    guestName: string;
    guestEmail: string;
    guestNote?: string;
  },
) {
  const response = await postJson(app, "/api/bookings", input);
  expect(response.status).toBe(201);
  return (await response.json()) as {
    id: string;
    eventTypeId: string;
    startAt: string;
    endAt: string;
    guestName: string;
    guestEmail: string;
    guestNote: string | null;
    createdAt: string;
  };
}

afterEach(() => {
  cleanupTempDirs();
});

describe("GET /api/host/bookings", () => {
  test("returns only upcoming bookings sorted by startAt with full guest details", async () => {
    const mutableClock = createMutableClock("2026-12-16T09:55:00.000Z");
    const { app } = createTestApp({ clock: mutableClock.clock });
    const eventType = await createEventType(app);

    await createBooking(app, {
      eventTypeId: eventType.id,
      startAt: "2026-12-16T10:00:00.000Z",
      guestName: "Иван Петров",
      guestEmail: "ivan@example.com",
      guestNote: "Тема звонка",
    });
    const later = await createBooking(app, {
      eventTypeId: eventType.id,
      startAt: "2026-12-17T11:00:00.000Z",
      guestName: "Анна Смирнова",
      guestEmail: "anna@example.com",
      guestNote: "Обсудим проект",
    });
    await createBooking(app, {
      eventTypeId: eventType.id,
      startAt: "2026-12-16T12:00:00.000Z",
      guestName: "Пётр",
      guestEmail: "petr@example.com",
    });

    // Move "now" to exactly the 12:00 booking start: earlier bookings are past
    // and a booking starting exactly now is excluded (strict startAt > now).
    mutableClock.set("2026-12-16T12:00:00.000Z");
    const response = await request(app, "/api/host/bookings", {
      headers: authorized,
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ items: [later] });
  });

  test("returns upcoming bookings in ascending startAt order", async () => {
    const mutableClock = createMutableClock("2026-12-16T09:55:00.000Z");
    const { app } = createTestApp({ clock: mutableClock.clock });
    const eventType = await createEventType(app);

    const later = await createBooking(app, {
      eventTypeId: eventType.id,
      startAt: "2026-12-17T11:00:00.000Z",
      guestName: "Второй",
      guestEmail: "second@example.com",
    });
    const earlier = await createBooking(app, {
      eventTypeId: eventType.id,
      startAt: "2026-12-16T10:00:00.000Z",
      guestName: "Первый",
      guestEmail: "first@example.com",
    });

    const response = await request(app, "/api/host/bookings", {
      headers: authorized,
    });

    expect(response.status).toBe(200);
    const body = (await response.json()) as { items: Array<{ id: string }> };
    expect(body.items.map((item) => item.id)).toEqual([earlier.id, later.id]);
  });

  test("returns an empty list when there are no upcoming bookings", async () => {
    const { app } = createTestApp();

    const response = await request(app, "/api/host/bookings", {
      headers: authorized,
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ items: [] });
  });

  test("returns identical 401 UNAUTHORIZED for missing, wrong-scheme and wrong secrets", async () => {
    const { app } = createTestApp();
    const cases: Array<Record<string, string>> = [
      {},
      { authorization: "Basic abc" },
      { authorization: "Bearer" },
      { authorization: `Bearer ${"x".repeat(32)}` },
      { authorization: "Bearer short" },
      { authorization: SECRET },
    ];

    for (const headers of cases) {
      const response = await request(app, "/api/host/bookings", { headers });
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({
        error: {
          code: "UNAUTHORIZED",
          message: "Требуется верный секрет Хоста.",
        },
      });
    }
  });

  test("does not expose a public booking read route or other booking details", async () => {
    const mutableClock = createMutableClock("2026-12-16T09:55:00.000Z");
    const { app } = createTestApp({ clock: mutableClock.clock });
    const eventType = await createEventType(app);
    const booking = await createBooking(app, {
      eventTypeId: eventType.id,
      startAt: "2026-12-16T10:00:00.000Z",
      guestName: "Иван Петров",
      guestEmail: "ivan@example.com",
      guestNote: "Секретная заметка",
    });

    const publicResponses = await Promise.all([
      request(app, `/api/host/bookings/${booking.id}`),
      request(app, "/api/bookings"),
      request(app, "/api/event-types"),
      request(app, "/api/host-config"),
    ]);

    expect(publicResponses[0]?.status).toBe(404);
    expect(await publicResponses[0]?.json()).toEqual({
      error: { code: "NOT_FOUND", message: "Маршрут не найден." },
    });
    expect(publicResponses[1]?.status).toBe(404);
    for (const response of publicResponses.slice(2)) {
      const text = await response.text();
      expect(text).not.toContain("Иван Петров");
      expect(text).not.toContain("ivan@example.com");
      expect(text).not.toContain("Секретная заметка");
      expect(text).not.toContain("createdAt");
      expect(text).not.toContain("monday");
    }
  });

  test("documents listUpcomingBookings and createEventType with bearerAuth security", async () => {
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
            security?: Array<Record<string, string[]>>;
            responses?: Record<string, unknown>;
          }
        >
      >;
    };

    const listOperation = spec.paths["/api/host/bookings"]?.get;
    expect(listOperation?.operationId).toBe("listUpcomingBookings");
    expect(listOperation?.tags).toEqual(["Bookings"]);
    expect(listOperation?.security).toEqual([{ bearerAuth: [] }]);
    expect(Object.keys(listOperation?.responses ?? {})).toEqual(
      expect.arrayContaining(["200", "401", "429", "503"]),
    );

    const createOperation = spec.paths["/api/event-types"]?.post;
    expect(createOperation?.security).toEqual([{ bearerAuth: [] }]);
    expect(Object.keys(createOperation?.responses ?? {})).toContain("429");

    for (const [path, method] of [
      ["/api/host-config", "get"],
      ["/api/event-types", "get"],
      ["/api/event-types/{eventTypeId}", "get"],
      ["/api/event-types/{eventTypeId}/slots", "get"],
      ["/api/bookings", "post"],
    ] as const) {
      expect(spec.paths[path]?.[method]?.security).toBeUndefined();
    }
  });
});

describe("failed host auth rate limiting", () => {
  test("blocks the 11th protected request after 10 failed attempts within a minute", async () => {
    const mutableClock = createMutableClock("2026-12-16T09:55:00.000Z");
    const { app } = createTestApp({ clock: mutableClock.clock });
    const clientIp = { "x-forwarded-for": "203.0.113.10" };

    for (let attempt = 0; attempt < 10; attempt += 1) {
      const response =
        attempt % 2 === 0
          ? await request(app, "/api/host/bookings", {
              headers: { ...clientIp, authorization: "Bearer wrong" },
            })
          : await postJson(
              app,
              "/api/event-types",
              { title: "Звонок", durationMinutes: 30 },
              { ...clientIp, authorization: "Basic abc" },
            );
      expect(response.status).toBe(401);
    }

    for (const headers of [
      clientIp,
      { ...clientIp, authorization: `Bearer ${SECRET}` },
      { ...clientIp, authorization: "Bearer wrong" },
    ]) {
      const response = await request(app, "/api/host/bookings", { headers });
      expect(response.status).toBe(429);
      const body = (await response.json()) as {
        error: { code: string; message: string };
      };
      expect(body.error.code).toBe("TOO_MANY_ATTEMPTS");
      expect(body.error.message.length).toBeGreaterThan(0);
    }

    const createResponse = await postJson(
      app,
      "/api/event-types",
      { title: "Звонок", durationMinutes: 30 },
      { ...clientIp, authorization: `Bearer ${SECRET}` },
    );
    expect(createResponse.status).toBe(429);

    mutableClock.advance(59_000);
    const stillBlocked = await request(app, "/api/host/bookings", {
      headers: { ...clientIp, authorization: `Bearer ${SECRET}` },
    });
    expect(stillBlocked.status).toBe(429);

    mutableClock.advance(2_000);
    const unblocked = await request(app, "/api/host/bookings", {
      headers: { ...clientIp, authorization: `Bearer ${SECRET}` },
    });
    expect(unblocked.status).toBe(200);
  });

  test("counts malformed-body protected requests as failed attempts", async () => {
    const { app } = createTestApp();
    const headers = { "x-forwarded-for": "203.0.113.16" };

    for (let attempt = 0; attempt < 10; attempt += 1) {
      const response = await postJson(app, "/api/event-types", "{", {
        ...headers,
        authorization: "Bearer wrong",
      });
      expect(response.status).toBe(401);
    }

    const blocked = await postJson(
      app,
      "/api/event-types",
      { title: "Звонок", durationMinutes: 30 },
      { ...headers, authorization: `Bearer ${SECRET}` },
    );
    expect(blocked.status).toBe(429);
    expect(await blocked.json()).toMatchObject({
      error: { code: "TOO_MANY_ATTEMPTS" },
    });
  });

  test("counts missing authorization headers as failed attempts", async () => {
    const { app } = createTestApp();
    const headers = { "x-forwarded-for": "203.0.113.11" };

    for (let attempt = 0; attempt < 10; attempt += 1) {
      const response = await request(app, "/api/host/bookings", { headers });
      expect(response.status).toBe(401);
    }

    const blocked = await request(app, "/api/host/bookings", {
      headers: { ...headers, authorization: `Bearer ${SECRET}` },
    });
    expect(blocked.status).toBe(429);
  });

  test("isolates counters by client IP and shares them across protected endpoints", async () => {
    const { app } = createTestApp();
    const attacker = { "x-forwarded-for": "203.0.113.12, 10.0.0.1" };
    const other = { "x-forwarded-for": "203.0.113.13" };

    for (let attempt = 0; attempt < 10; attempt += 1) {
      const response = await request(app, "/api/host/bookings", {
        headers: attacker,
      });
      expect(response.status).toBe(401);
    }

    const blocked = await request(app, "/api/host/bookings", {
      headers: { ...attacker, authorization: `Bearer ${SECRET}` },
    });
    expect(blocked.status).toBe(429);

    const otherResponse = await request(app, "/api/host/bookings", {
      headers: { ...other, authorization: `Bearer ${SECRET}` },
    });
    expect(otherResponse.status).toBe(200);
  });

  test("resets the counter after successful authentication", async () => {
    const { app } = createTestApp();
    const headers = { "x-forwarded-for": "203.0.113.14" };

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const failed = await request(app, "/api/host/bookings", {
        headers: { ...headers, authorization: "Bearer wrong" },
      });
      expect(failed.status).toBe(401);
    }

    const success = await request(app, "/api/host/bookings", {
      headers: { ...headers, authorization: `Bearer ${SECRET}` },
    });
    expect(success.status).toBe(200);

    for (let attempt = 0; attempt < 9; attempt += 1) {
      const failed = await request(app, "/api/host/bookings", {
        headers: { ...headers, authorization: "Bearer wrong" },
      });
      expect(failed.status).toBe(401);
    }

    const stillAllowed = await request(app, "/api/host/bookings", {
      headers: { ...headers, authorization: `Bearer ${SECRET}` },
    });
    expect(stillAllowed.status).toBe(200);
  });

  test("works with x-real-ip when x-forwarded-for is absent", async () => {
    const { app } = createTestApp();
    const headers = { "x-real-ip": "203.0.113.15" };

    for (let attempt = 0; attempt < 10; attempt += 1) {
      const response = await request(app, "/api/host/bookings", { headers });
      expect(response.status).toBe(401);
    }

    const blocked = await request(app, "/api/host/bookings", {
      headers: { ...headers, authorization: `Bearer ${SECRET}` },
    });
    expect(blocked.status).toBe(429);
  });
});

describe("listUpcomingBookings storage errors", () => {
  test("maps SQLITE_BUSY and busy snapshots to 503 STORAGE_BUSY", () => {
    const busyErrors = [
      Object.assign(new Error("database is locked"), {
        code: "SQLITE_BUSY",
      }),
      Object.assign(new Error("database is locked"), {
        code: "SQLITE_BUSY_SNAPSHOT",
        errno: 517,
      }),
      Object.assign(new Error("database is locked"), { errno: 5 }),
    ];

    for (const busyError of busyErrors) {
      const fakeDb = {
        query() {
          return {
            all() {
              throw busyError;
            },
          };
        },
      } as unknown as Database;

      let caught: unknown;
      try {
        listUpcomingBookings(fakeDb, {
          now: () => new Date("2026-12-16T09:55:00.000Z"),
        });
      } catch (error) {
        caught = error;
      }
      expect(caught).toMatchObject({
        status: 503,
        code: "STORAGE_BUSY",
        message: "Сервис временно недоступен. Попробуйте ещё раз.",
      });
    }
  });
});
