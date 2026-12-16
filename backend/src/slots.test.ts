import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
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

const tempDirs: string[] = [];
const SECRET = "s".repeat(32);
const authorized = { authorization: `Bearer ${SECRET}` };

const fixedClock: Clock = {
  now: () => new Date("2026-12-16T09:55:00.000Z"),
};

interface Slot {
  startAt: string;
  endAt: string;
}

interface SlotsBody {
  timezone: string;
  slots: Slot[];
}

function createTestApp(
  options: { clock?: Clock; config?: Partial<HostConfig> } = {},
) {
  const dir = mkdtempSync(join(tmpdir(), "callme-slots-test-"));
  tempDirs.push(dir);
  const databasePath = join(dir, "callme.sqlite");
  const app = createApp({
    config: {
      timezone: "Europe/Moscow",
      workingHours: defaultWorkingHours(),
      secret: SECRET,
      ...options.config,
    },
    clock: options.clock ?? fixedClock,
    databasePath,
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
  durationMinutes: number,
  title = `Звонок ${durationMinutes} минут`,
) {
  const response = await request(app, "/api/event-types", {
    method: "POST",
    headers: { "content-type": "application/json", ...authorized },
    body: JSON.stringify({ title, durationMinutes }),
  });
  expect(response.status).toBe(201);
  return (await response.json()) as { id: string };
}

function seedBooking(
  databasePath: string,
  options: {
    id?: string;
    eventTypeId: string;
    startAt: string;
    endAt: string;
  },
) {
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
  return (await response.json()) as SlotsBody;
}

function workingHours(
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

function last<T>(items: T[]): T | undefined {
  return items[items.length - 1];
}

function parseErrorEnvelope(body: unknown) {
  return body as {
    error: {
      code: string;
      message: string;
      details?: Array<{ field: string; message: string }>;
    };
  };
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("GET /api/event-types/:eventTypeId/slots", () => {
  test("returns 404 EVENT_TYPE_NOT_FOUND for an unknown event type", async () => {
    const { app } = createTestApp();

    const response = await request(app, "/api/event-types/unknown-id/slots");

    expect(response.status).toBe(404);
    const body = (await response.json()) as {
      error: { code: string; message: string };
    };
    expect(body.error.code).toBe("EVENT_TYPE_NOT_FOUND");
    expect(body.error.message.length).toBeGreaterThan(0);
  });

  test("returns sorted slots for the full 14-day host window by default", async () => {
    const { app } = createTestApp();
    const eventType = await createEventType(app, 30);

    const body = await getSlots(app, eventType.id);

    expect(body.timezone).toBe("Europe/Moscow");
    expect(body.slots).toHaveLength(334);
    expect(body.slots[0]).toEqual({
      startAt: "2026-12-16T10:00:00.000Z",
      endAt: "2026-12-16T10:30:00.000Z",
    });
    expect(last(body.slots)).toEqual({
      startAt: "2026-12-29T14:30:00.000Z",
      endAt: "2026-12-29T15:00:00.000Z",
    });

    for (let index = 1; index < body.slots.length; index += 1) {
      const previous = body.slots[index - 1];
      const current = body.slots[index];
      expect(previous && current).toBeTruthy();
      expect(Date.parse(current?.startAt ?? "")).toBeGreaterThan(
        Date.parse(previous?.startAt ?? ""),
      );
    }

    for (const slot of body.slots) {
      expect(Date.parse(slot.endAt) - Date.parse(slot.startAt)).toBe(
        30 * 60_000,
      );
      expect(Object.keys(slot).sort()).toEqual(["endAt", "startAt"]);
    }

    expect(
      body.slots.every(
        (slot) =>
          Date.parse(slot.startAt) < Date.parse("2026-12-29T21:00:00.000Z"),
      ),
    ).toBe(true);
    expect(
      body.slots.filter((slot) => slot.startAt.startsWith("2026-12-19")),
    ).toEqual([]);
    expect(
      body.slots.filter((slot) => slot.startAt.startsWith("2026-12-20")),
    ).toEqual([]);
  });

  test("builds a 15-minute grid for 30 and 60 minute durations", async () => {
    const { app } = createTestApp();
    const shortType = await createEventType(app, 30);
    const longType = await createEventType(app, 60);
    const dayQuery = "?from=2026-12-17&to=2026-12-17";

    const shortSlots = (await getSlots(app, shortType.id, dayQuery)).slots;
    const longSlots = (await getSlots(app, longType.id, dayQuery)).slots;

    expect(shortSlots).toHaveLength(35);
    expect(shortSlots[0]).toEqual({
      startAt: "2026-12-17T06:00:00.000Z",
      endAt: "2026-12-17T06:30:00.000Z",
    });
    expect(shortSlots[1]).toEqual({
      startAt: "2026-12-17T06:15:00.000Z",
      endAt: "2026-12-17T06:45:00.000Z",
    });
    expect(last(shortSlots)).toEqual({
      startAt: "2026-12-17T14:30:00.000Z",
      endAt: "2026-12-17T15:00:00.000Z",
    });

    expect(longSlots).toHaveLength(33);
    expect(longSlots[0]).toEqual({
      startAt: "2026-12-17T06:00:00.000Z",
      endAt: "2026-12-17T07:00:00.000Z",
    });
    expect(longSlots[1]).toEqual({
      startAt: "2026-12-17T06:15:00.000Z",
      endAt: "2026-12-17T07:15:00.000Z",
    });
    expect(last(longSlots)).toEqual({
      startAt: "2026-12-17T14:00:00.000Z",
      endAt: "2026-12-17T15:00:00.000Z",
    });

    for (const slot of shortSlots) {
      expect(Date.parse(slot.endAt) - Date.parse(slot.startAt)).toBe(
        30 * 60_000,
      );
    }
    for (const slot of longSlots) {
      expect(Date.parse(slot.endAt) - Date.parse(slot.startAt)).toBe(
        60 * 60_000,
      );
    }
  });

  test("validates from/to format, real calendar dates and ordering", async () => {
    const { app } = createTestApp();
    const eventType = await createEventType(app, 30);

    const cases: Array<{ query: string; fields: string[] }> = [
      { query: "?from=2026-12-17T00:00", fields: ["from"] },
      { query: "?from=17.12.2026", fields: ["from"] },
      { query: "?from=2026-2-3", fields: ["from"] },
      { query: "?from=", fields: ["from"] },
      { query: "?from=2026-02-30", fields: ["from"] },
      { query: "?from=2026-13-01", fields: ["from"] },
      { query: "?to=2026-12-32", fields: ["to"] },
      { query: "?to=2025-02-29", fields: ["to"] },
      { query: "?from=bad&to=also-bad", fields: ["from", "to"] },
      {
        query: "?from=2026-12-18&to=2026-12-17",
        fields: ["from"],
      },
    ];

    for (const { query, fields } of cases) {
      const response = await request(
        app,
        `/api/event-types/${eventType.id}/slots${query}`,
      );

      expect(response.status).toBe(422);
      const body = parseErrorEnvelope(await response.json());
      expect(body.error.code).toBe("VALIDATION_ERROR");
      expect(body.error.message.length).toBeGreaterThan(0);
      expect(body.error.details?.map((detail) => detail.field)).toEqual(
        expect.arrayContaining(fields),
      );
      for (const detail of body.error.details ?? []) {
        expect(detail.message.length).toBeGreaterThan(0);
      }
    }
  });

  test("intersects the requested range with the booking window", async () => {
    const { app } = createTestApp();
    const eventType = await createEventType(app, 30);

    const beforeWindow = await getSlots(
      app,
      eventType.id,
      "?from=2026-12-01&to=2026-12-15",
    );
    expect(beforeWindow.slots).toEqual([]);

    const afterWindow = await getSlots(
      app,
      eventType.id,
      "?from=2026-12-30&to=2027-01-10",
    );
    expect(afterWindow.slots).toEqual([]);

    const outsideOnly = await getSlots(app, eventType.id, "?from=2027-01-01");
    expect(outsideOnly.slots).toEqual([]);

    const endingBeforeToday = await getSlots(
      app,
      eventType.id,
      "?to=2026-12-15",
    );
    expect(endingBeforeToday.slots).toEqual([]);

    const clampedStart = await getSlots(
      app,
      eventType.id,
      "?from=2026-12-01&to=2026-12-16",
    );
    expect(clampedStart.slots.length).toBeGreaterThan(0);
    expect(
      clampedStart.slots.every((slot) => slot.startAt.startsWith("2026-12-16")),
    ).toBe(true);

    const clampedEnd = await getSlots(
      app,
      eventType.id,
      "?from=2026-12-29&to=2027-01-10",
    );
    expect(clampedEnd.slots.length).toBeGreaterThan(0);
    expect(
      clampedEnd.slots.every((slot) => slot.startAt.startsWith("2026-12-29")),
    ).toBe(true);

    const onlyFrom = await getSlots(app, eventType.id, "?from=2026-12-29");
    expect(onlyFrom.slots).toEqual(clampedEnd.slots);

    const onlyTo = await getSlots(app, eventType.id, "?to=2026-12-16");
    expect(onlyTo.slots).toEqual(clampedStart.slots);
  });

  test("returns an empty list for a day without working hours", async () => {
    const { app } = createTestApp();
    const eventType = await createEventType(app, 30);

    const body = await getSlots(
      app,
      eventType.id,
      "?from=2026-12-19&to=2026-12-20",
    );

    expect(body).toEqual({ timezone: "Europe/Moscow", slots: [] });
  });

  test("returns an empty list with the host timezone when there are no slots", async () => {
    const { app } = createTestApp({
      config: { timezone: "America/New_York" },
    });
    const eventType = await createEventType(app, 30);

    const body = await getSlots(
      app,
      eventType.id,
      "?from=2026-12-19&to=2026-12-20",
    );

    expect(body).toEqual({ timezone: "America/New_York", slots: [] });
  });

  test("does not let slots cross breaks or exceed the working interval end", async () => {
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
    const eventType = await createEventType(app, 60);

    const slots = (
      await getSlots(app, eventType.id, "?from=2026-12-17&to=2026-12-17")
    ).slots;

    const starts = slots.map((slot) => slot.startAt);
    expect(starts).toHaveLength(26);
    expect(starts[0]).toBe("2026-12-17T06:00:00.000Z");
    expect(starts).toContain("2026-12-17T09:00:00.000Z");
    expect(starts).not.toContain("2026-12-17T09:15:00.000Z");
    expect(starts).not.toContain("2026-12-17T09:30:00.000Z");
    expect(starts).toContain("2026-12-17T11:00:00.000Z");
    expect(last(starts)).toBe("2026-12-17T14:00:00.000Z");
    expect(last(slots)?.endAt).toBe("2026-12-17T15:00:00.000Z");

    for (const slot of slots) {
      const startMs = Date.parse(slot.startAt);
      const endMs = Date.parse(slot.endAt);
      expect(endMs - startMs).toBe(60 * 60_000);
      const inMorning =
        startMs >= Date.parse("2026-12-17T06:00:00.000Z") &&
        endMs <= Date.parse("2026-12-17T10:00:00.000Z");
      const inAfternoon =
        startMs >= Date.parse("2026-12-17T11:00:00.000Z") &&
        endMs <= Date.parse("2026-12-17T15:00:00.000Z");
      expect(inMorning || inAfternoon).toBe(true);
    }
  });

  test("fits the last 30-minute start exactly before a break", async () => {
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
    const eventType = await createEventType(app, 30);

    const slots = (
      await getSlots(app, eventType.id, "?from=2026-12-17&to=2026-12-17")
    ).slots;
    const starts = slots.map((slot) => slot.startAt);

    expect(starts).toContain("2026-12-17T09:30:00.000Z");
    expect(starts).not.toContain("2026-12-17T09:45:00.000Z");
    expect(
      slots.find((slot) => slot.startAt === "2026-12-17T09:30:00.000Z")?.endAt,
    ).toBe("2026-12-17T10:00:00.000Z");
    expect(starts).toContain("2026-12-17T14:30:00.000Z");
  });

  test("excludes slots that start at or before now and keeps strictly future slots", async () => {
    let nowIso = "2026-12-16T06:00:00.000Z";
    const clock: Clock = { now: () => new Date(nowIso) };
    const { app } = createTestApp({ clock });
    const eventType = await createEventType(app, 30);
    const query = "?from=2026-12-16&to=2026-12-16";

    const atNow = (await getSlots(app, eventType.id, query)).slots;
    expect(atNow[0]).toEqual({
      startAt: "2026-12-16T06:15:00.000Z",
      endAt: "2026-12-16T06:45:00.000Z",
    });
    expect(atNow.map((slot) => slot.startAt)).not.toContain(
      "2026-12-16T06:00:00.000Z",
    );

    nowIso = "2026-12-16T05:59:59.999Z";
    const justBefore = (await getSlots(app, eventType.id, query)).slots;
    expect(justBefore[0]).toEqual({
      startAt: "2026-12-16T06:00:00.000Z",
      endAt: "2026-12-16T06:30:00.000Z",
    });
  });

  test("excludes slots overlapping bookings of any event type and allows adjacent boundaries", async () => {
    const { app, databasePath } = createTestApp();
    const shortType = await createEventType(app, 30, "Короткий звонок");
    const longType = await createEventType(app, 60, "Длинный звонок");
    seedBooking(databasePath, {
      eventTypeId: longType.id,
      startAt: "2026-12-17T07:00:00.000Z",
      endAt: "2026-12-17T08:00:00.000Z",
    });
    const query = "?from=2026-12-17&to=2026-12-17";

    const shortSlots = (await getSlots(app, shortType.id, query)).slots;
    const shortStarts = shortSlots.map((slot) => slot.startAt);
    expect(shortStarts).toHaveLength(30);
    expect(shortStarts).toContain("2026-12-17T06:30:00.000Z");
    for (const removed of [
      "2026-12-17T06:45:00.000Z",
      "2026-12-17T07:00:00.000Z",
      "2026-12-17T07:15:00.000Z",
      "2026-12-17T07:30:00.000Z",
      "2026-12-17T07:45:00.000Z",
    ]) {
      expect(shortStarts).not.toContain(removed);
    }
    expect(shortStarts).toContain("2026-12-17T08:00:00.000Z");
    expect(shortStarts).toContain("2026-12-17T06:00:00.000Z");

    const longSlots = (await getSlots(app, longType.id, query)).slots;
    const longStarts = longSlots.map((slot) => slot.startAt);
    expect(longStarts).toHaveLength(26);
    expect(longStarts).toContain("2026-12-17T06:00:00.000Z");
    expect(longStarts).toContain("2026-12-17T08:00:00.000Z");
    for (const removed of [
      "2026-12-17T06:15:00.000Z",
      "2026-12-17T06:30:00.000Z",
      "2026-12-17T06:45:00.000Z",
      "2026-12-17T07:00:00.000Z",
      "2026-12-17T07:15:00.000Z",
      "2026-12-17T07:30:00.000Z",
      "2026-12-17T07:45:00.000Z",
    ]) {
      expect(longStarts).not.toContain(removed);
    }
  });

  test("handles adjacent bookings and returns an empty list when the whole day is occupied", async () => {
    const { app, databasePath } = createTestApp();
    const shortType = await createEventType(app, 30, "Короткий звонок");
    const longType = await createEventType(app, 60, "Длинный звонок");
    seedBooking(databasePath, {
      eventTypeId: longType.id,
      startAt: "2026-12-17T07:00:00.000Z",
      endAt: "2026-12-17T08:00:00.000Z",
    });
    seedBooking(databasePath, {
      eventTypeId: longType.id,
      startAt: "2026-12-17T08:00:00.000Z",
      endAt: "2026-12-17T09:00:00.000Z",
    });
    seedBooking(databasePath, {
      eventTypeId: longType.id,
      startAt: "2026-12-18T06:00:00.000Z",
      endAt: "2026-12-18T15:00:00.000Z",
    });

    const adjacent = (
      await getSlots(app, shortType.id, "?from=2026-12-17&to=2026-12-17")
    ).slots.map((slot) => slot.startAt);
    expect(adjacent).toContain("2026-12-17T06:30:00.000Z");
    expect(adjacent).toContain("2026-12-17T09:00:00.000Z");
    expect(adjacent).not.toContain("2026-12-17T08:00:00.000Z");

    const full = await getSlots(
      app,
      shortType.id,
      "?from=2026-12-18&to=2026-12-18",
    );
    expect(full).toEqual({ timezone: "Europe/Moscow", slots: [] });
  });
});

describe("DST handling", () => {
  test("spring forward: grid stays in real UTC and skips nonexistent local starts", async () => {
    const { app } = createTestApp({
      clock: { now: () => new Date("2026-03-08T05:00:00.000Z") },
      config: {
        timezone: "America/New_York",
        workingHours: workingHours({
          sunday: [{ start: "01:00", end: "05:00" }],
        }),
      },
    });
    const eventType = await createEventType(app, 60);

    const slots = (
      await getSlots(app, eventType.id, "?from=2026-03-08&to=2026-03-08")
    ).slots;

    expect(slots.map((slot) => slot.startAt)).toEqual([
      "2026-03-08T06:00:00.000Z",
      "2026-03-08T06:15:00.000Z",
      "2026-03-08T06:30:00.000Z",
      "2026-03-08T06:45:00.000Z",
      "2026-03-08T07:00:00.000Z",
      "2026-03-08T07:15:00.000Z",
      "2026-03-08T07:30:00.000Z",
      "2026-03-08T07:45:00.000Z",
      "2026-03-08T08:00:00.000Z",
    ]);
    expect(last(slots)?.endAt).toBe("2026-03-08T09:00:00.000Z");
    for (const slot of slots) {
      expect(Date.parse(slot.endAt) - Date.parse(slot.startAt)).toBe(
        60 * 60_000,
      );
    }
  });

  test("spring forward: a boundary inside the gap shifts to the first existing instant", async () => {
    const { app } = createTestApp({
      clock: { now: () => new Date("2026-03-08T05:00:00.000Z") },
      config: {
        timezone: "America/New_York",
        workingHours: workingHours({
          sunday: [
            { start: "01:00", end: "02:30" },
            { start: "02:45", end: "04:00" },
          ],
        }),
      },
    });
    const shortType = await createEventType(app, 30);
    const longType = await createEventType(app, 60);

    const shortSlots = (
      await getSlots(app, shortType.id, "?from=2026-03-08&to=2026-03-08")
    ).slots;
    expect(shortSlots.map((slot) => slot.startAt)).toEqual([
      "2026-03-08T06:00:00.000Z",
      "2026-03-08T06:15:00.000Z",
      "2026-03-08T06:30:00.000Z",
      "2026-03-08T07:00:00.000Z",
      "2026-03-08T07:15:00.000Z",
      "2026-03-08T07:30:00.000Z",
    ]);

    const longSlots = (
      await getSlots(app, longType.id, "?from=2026-03-08&to=2026-03-08")
    ).slots;
    expect(longSlots.map((slot) => slot.startAt)).toEqual([
      "2026-03-08T06:00:00.000Z",
      "2026-03-08T07:00:00.000Z",
    ]);
  });

  test("fall back: ambiguous boundaries use the earlier occurrence without duplicates", async () => {
    const { app } = createTestApp({
      clock: { now: () => new Date("2026-11-01T04:00:00.000Z") },
      config: {
        timezone: "America/New_York",
        workingHours: workingHours({
          sunday: [{ start: "01:00", end: "01:30" }],
        }),
      },
    });
    const eventType = await createEventType(app, 30);

    const slots = (
      await getSlots(app, eventType.id, "?from=2026-11-01&to=2026-11-01")
    ).slots;

    expect(slots).toEqual([
      {
        startAt: "2026-11-01T05:00:00.000Z",
        endAt: "2026-11-01T05:30:00.000Z",
      },
    ]);
  });

  test("fall back: grid and duration stay in real UTC across the repeated hour", async () => {
    const { app } = createTestApp({
      clock: { now: () => new Date("2026-11-01T04:00:00.000Z") },
      config: {
        timezone: "America/New_York",
        workingHours: workingHours({
          sunday: [{ start: "01:00", end: "03:00" }],
        }),
      },
    });
    const eventType = await createEventType(app, 60);

    const slots = (
      await getSlots(app, eventType.id, "?from=2026-11-01&to=2026-11-01")
    ).slots;

    expect(slots.map((slot) => slot.startAt)).toEqual([
      "2026-11-01T05:00:00.000Z",
      "2026-11-01T05:15:00.000Z",
      "2026-11-01T05:30:00.000Z",
      "2026-11-01T05:45:00.000Z",
      "2026-11-01T06:00:00.000Z",
      "2026-11-01T06:15:00.000Z",
      "2026-11-01T06:30:00.000Z",
      "2026-11-01T06:45:00.000Z",
      "2026-11-01T07:00:00.000Z",
    ]);
    expect(new Set(slots.map((slot) => slot.startAt)).size).toBe(slots.length);
    expect(
      new Set(slots.map((slot) => `${slot.startAt}|${slot.endAt}`)).size,
    ).toBe(slots.length);
    for (const slot of slots) {
      expect(Date.parse(slot.endAt) - Date.parse(slot.startAt)).toBe(
        60 * 60_000,
      );
    }
  });

  test("converts local day and window boundaries across DST transitions", async () => {
    const { app } = createTestApp({
      clock: { now: () => new Date("2026-03-08T05:00:00.000Z") },
      config: {
        timezone: "America/New_York",
        workingHours: workingHours({
          sunday: [{ start: "09:00", end: "10:00" }],
          monday: [{ start: "09:00", end: "10:00" }],
        }),
      },
    });
    const eventType = await createEventType(app, 30);

    const slots = (
      await getSlots(app, eventType.id, "?from=2026-03-08&to=2026-03-09")
    ).slots;

    expect(slots).toEqual([
      {
        startAt: "2026-03-08T13:00:00.000Z",
        endAt: "2026-03-08T13:30:00.000Z",
      },
      {
        startAt: "2026-03-08T13:15:00.000Z",
        endAt: "2026-03-08T13:45:00.000Z",
      },
      {
        startAt: "2026-03-08T13:30:00.000Z",
        endAt: "2026-03-08T14:00:00.000Z",
      },
      {
        startAt: "2026-03-09T13:00:00.000Z",
        endAt: "2026-03-09T13:30:00.000Z",
      },
      {
        startAt: "2026-03-09T13:15:00.000Z",
        endAt: "2026-03-09T13:45:00.000Z",
      },
      {
        startAt: "2026-03-09T13:30:00.000Z",
        endAt: "2026-03-09T14:00:00.000Z",
      },
    ]);
  });
});
