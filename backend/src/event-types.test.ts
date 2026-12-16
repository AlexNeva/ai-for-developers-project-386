import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import type { Clock } from "./clock";
import {
  authorizedHeaders as authorized,
  cleanupTempDirs,
  createTestApp,
  fixedClock,
  postJson,
  request,
  type TestApp,
} from "./testHarness";

afterEach(() => {
  cleanupTempDirs();
});

function postEventType(
  app: TestApp,
  body: unknown,
  headers: Record<string, string> = {},
) {
  return postJson(app, "/api/event-types", body, headers);
}

describe("GET /api/host-config", () => {
  test("returns the host timezone", async () => {
    const { app } = createTestApp({
      config: { timezone: "Europe/Moscow" },
    });

    const response = await request(app, "/api/host-config");

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ timezone: "Europe/Moscow" });
  });

  test("returns UTC when the host timezone is UTC", async () => {
    const { app } = createTestApp({ config: { timezone: "UTC" } });

    const response = await request(app, "/api/host-config");

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ timezone: "UTC" });
  });
});

describe("POST /api/event-types", () => {
  test("creates an event type with a server id, trimmed title and default description", async () => {
    const { app } = createTestApp({ clock: fixedClock });

    const response = await postEventType(
      app,
      { title: "  Звонок 30 минут  ", durationMinutes: 30 },
      authorized,
    );

    expect(response.status).toBe(201);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toEqual({
      id: expect.stringMatching(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      ),
      title: "Звонок 30 минут",
      description: "",
      durationMinutes: 30,
    });
    expect(body).not.toHaveProperty("createdAt");
  });

  test("stores a provided description and accepts boundary lengths", async () => {
    const { app } = createTestApp();

    const response = await postEventType(
      app,
      {
        title: "a".repeat(120),
        description: "b".repeat(1000),
        durationMinutes: 240,
      },
      authorized,
    );

    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({
      id: expect.any(String),
      title: "a".repeat(120),
      description: "b".repeat(1000),
      durationMinutes: 240,
    });
  });

  test("returns the same 401 for missing, wrong-scheme and wrong secrets", async () => {
    const { app } = createTestApp();
    const cases: Array<Record<string, string>> = [
      {},
      { authorization: "Basic abc" },
      { authorization: `Bearer ${"x".repeat(32)}` },
      { authorization: "Bearer short" },
    ];

    for (const headers of cases) {
      const response = await postEventType(
        app,
        { title: "Звонок", durationMinutes: 30 },
        headers,
      );

      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({
        error: {
          code: "UNAUTHORIZED",
          message: "Требуется верный секрет Хоста.",
        },
      });
    }

    const list = await request(app, "/api/event-types");
    expect(await list.json()).toEqual({ items: [] });
  });

  test("returns 422 VALIDATION_ERROR with field details for invalid input", async () => {
    const { app } = createTestApp();
    const cases: Array<{
      body: unknown;
      fields: string[];
    }> = [
      { body: { title: "   ", durationMinutes: 30 }, fields: ["title"] },
      { body: { title: "", durationMinutes: 30 }, fields: ["title"] },
      {
        body: { title: "a".repeat(121), durationMinutes: 30 },
        fields: ["title"],
      },
      { body: { title: "Звонок" }, fields: ["durationMinutes"] },
      { body: { durationMinutes: 30 }, fields: ["title"] },
      { body: {}, fields: ["title", "durationMinutes"] },
      {
        body: {
          title: "Звонок",
          description: "b".repeat(1001),
          durationMinutes: 30,
        },
        fields: ["description"],
      },
      {
        body: { title: "Звонок", durationMinutes: 20 },
        fields: ["durationMinutes"],
      },
      {
        body: { title: "Звонок", durationMinutes: 300 },
        fields: ["durationMinutes"],
      },
      {
        body: { title: "Звонок", durationMinutes: 30.5 },
        fields: ["durationMinutes"],
      },
      {
        body: { title: "Звонок", durationMinutes: "30" },
        fields: ["durationMinutes"],
      },
    ];

    for (const { body, fields } of cases) {
      const response = await postEventType(app, body, authorized);

      expect(response.status).toBe(422);
      const payload = (await response.json()) as {
        error: {
          code: string;
          message: string;
          details?: Array<{ field: string; message: string }>;
        };
      };
      expect(payload.error.code).toBe("VALIDATION_ERROR");
      expect(payload.error.message.length).toBeGreaterThan(0);
      expect(payload.error.details?.map((detail) => detail.field)).toEqual(
        expect.arrayContaining(fields),
      );
      for (const detail of payload.error.details ?? []) {
        expect(detail.message.length).toBeGreaterThan(0);
      }
    }

    const list = await request(app, "/api/event-types");
    expect(await list.json()).toEqual({ items: [] });
  });

  test("maps SQLITE_BUSY during event type creation to 503 STORAGE_BUSY", async () => {
    const { app, databasePath } = createTestApp({ busyTimeoutMs: 25 });
    const locker = new Database(databasePath);
    try {
      locker.run("BEGIN IMMEDIATE");
      const response = await postEventType(
        app,
        { title: "Звонок", durationMinutes: 30 },
        authorized,
      );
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

    const retry = await postEventType(
      app,
      { title: "Звонок", durationMinutes: 30 },
      authorized,
    );
    expect(retry.status).toBe(201);
  });

  test("returns 422 VALIDATION_ERROR for malformed JSON with a valid secret", async () => {
    const { app } = createTestApp();

    const response = await postEventType(app, "{", authorized);

    expect(response.status).toBe(422);
    const body = (await response.json()) as {
      error: { code: string; message: string };
    };
    expect(body.error.code).toBe("VALIDATION_ERROR");
    expect(body.error.message.length).toBeGreaterThan(0);
  });

  test("checks authorization before parsing malformed JSON", async () => {
    const { app } = createTestApp();

    const unauthorizedCases: Array<Record<string, string>> = [
      {},
      { authorization: "Bearer wrong" },
    ];
    for (const headers of unauthorizedCases) {
      const response = await postEventType(app, "{", headers);

      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({
        error: {
          code: "UNAUTHORIZED",
          message: "Требуется верный секрет Хоста.",
        },
      });
    }
  });
});

describe("GET /api/event-types and GET /api/event-types/:eventTypeId", () => {
  test("returns an empty list when there are no event types", async () => {
    const { app } = createTestApp();

    const response = await request(app, "/api/event-types");

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ items: [] });
  });

  test("returns public event types sorted by createdAt then id without createdAt", async () => {
    let current = new Date("2026-12-16T10:00:00.000Z");
    const clock: Clock = { now: () => new Date(current) };
    const { app } = createTestApp({ clock });

    const first = (await (
      await postEventType(
        app,
        { title: "Первый", description: "Описание", durationMinutes: 30 },
        authorized,
      )
    ).json()) as { id: string };
    current = new Date("2026-12-16T10:01:00.000Z");
    const second = (await (
      await postEventType(
        app,
        { title: "Второй", durationMinutes: 60 },
        authorized,
      )
    ).json()) as { id: string };

    const response = await request(app, "/api/event-types");

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      items: [
        {
          id: first.id,
          title: "Первый",
          description: "Описание",
          durationMinutes: 30,
        },
        {
          id: second.id,
          title: "Второй",
          description: "",
          durationMinutes: 60,
        },
      ],
    });
  });

  test("breaks equal createdAt ties by id ascending", async () => {
    const { app } = createTestApp({
      clock: { now: () => new Date("2026-12-16T10:00:00.000Z") },
    });

    const created = await Promise.all(
      [1, 2, 3].map(async (index) => {
        const response = await postEventType(
          app,
          { title: `Тип ${index}`, durationMinutes: 30 },
          authorized,
        );
        return (await response.json()) as { id: string };
      }),
    );

    const response = await request(app, "/api/event-types");
    const body = (await response.json()) as { items: Array<{ id: string }> };
    const expectedIds = created.map((item) => item.id).sort();
    expect(body.items.map((item) => item.id)).toEqual(expectedIds);
  });

  test("returns a single public event type by id", async () => {
    const { app } = createTestApp();
    const created = (await (
      await postEventType(
        app,
        { title: "Звонок", description: "Обсудим проект", durationMinutes: 45 },
        authorized,
      )
    ).json()) as { id: string };

    const response = await request(app, `/api/event-types/${created.id}`);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      id: created.id,
      title: "Звонок",
      description: "Обсудим проект",
      durationMinutes: 45,
    });
  });

  test("returns 404 EVENT_TYPE_NOT_FOUND for an unknown id", async () => {
    const { app } = createTestApp();

    const response = await request(app, "/api/event-types/unknown-id");

    expect(response.status).toBe(404);
    const body = (await response.json()) as {
      error: { code: string; message: string };
    };
    expect(body.error.code).toBe("EVENT_TYPE_NOT_FOUND");
    expect(body.error.message.length).toBeGreaterThan(0);
  });
});

describe("OpenAPI contract", () => {
  interface Operation {
    operationId?: string;
    summary?: string;
    tags?: string[];
    security?: Array<Record<string, string[]>>;
  }

  interface Spec {
    components?: {
      securitySchemes?: Record<string, { type: string; scheme: string }>;
    };
    paths: Record<string, Record<string, Operation>>;
  }

  async function fetchSpec(app: TestApp): Promise<Spec> {
    const response = await request(app, "/openapi/json");
    expect(response.status).toBe(200);
    return (await response.json()) as Spec;
  }

  test("declares operation ids, tags, summaries and bearerAuth security", async () => {
    const { app } = createTestApp();
    const spec = await fetchSpec(app);

    expect(spec.components?.securitySchemes?.bearerAuth).toEqual({
      type: "http",
      scheme: "bearer",
    });

    const expected: Array<{
      path: string;
      method: string;
      operationId: string;
      tags: string[];
      secured: boolean;
    }> = [
      {
        path: "/api/host-config",
        method: "get",
        operationId: "getHostConfig",
        tags: ["Config"],
        secured: false,
      },
      {
        path: "/api/event-types",
        method: "get",
        operationId: "listEventTypes",
        tags: ["EventTypes"],
        secured: false,
      },
      {
        path: "/api/event-types/{eventTypeId}",
        method: "get",
        operationId: "getEventType",
        tags: ["EventTypes"],
        secured: false,
      },
      {
        path: "/api/event-types",
        method: "post",
        operationId: "createEventType",
        tags: ["EventTypes"],
        secured: true,
      },
      {
        path: "/api/event-types/{eventTypeId}/slots",
        method: "get",
        operationId: "listEventTypeSlots",
        tags: ["Slots"],
        secured: false,
      },
    ];

    for (const item of expected) {
      const operation = spec.paths[item.path]?.[item.method];
      expect(operation?.operationId).toBe(item.operationId);
      expect(operation?.summary?.length).toBeGreaterThan(0);
      expect(operation?.tags).toEqual(item.tags);
      if (item.secured) {
        expect(operation?.security).toEqual([{ bearerAuth: [] }]);
      } else {
        expect(operation?.security).toBeUndefined();
      }
    }
  });

  test("public EventType response schemas omit createdAt", async () => {
    const { app } = createTestApp();
    const spec = (await fetchSpec(app)) as unknown as {
      paths: Record<
        string,
        Record<
          string,
          {
            responses: Record<
              string,
              { content?: Record<string, { schema?: unknown }> }
            >;
          }
        >
      >;
    };

    const listResponse =
      spec.paths["/api/event-types"]?.get?.responses["200"]?.content?.[
        "application/json"
      ]?.schema;
    const serialized = JSON.stringify(listResponse);
    expect(serialized).toContain("durationMinutes");
    expect(serialized).not.toContain("createdAt");
  });
});
