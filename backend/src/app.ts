import type { Database } from "bun:sqlite";
import { openapi } from "@elysia/openapi";
import { Type } from "@sinclair/typebox";
import { Elysia, t } from "elysia";
import { createHostAuthorizer } from "./auth";
import {
  insertBooking,
  listUpcomingBookings,
  validateCreateBookingInput,
} from "./bookings";
import type { Clock } from "./clock";
import type { HostConfig } from "./config";
import { openDatabase } from "./database";
import {
  AppError,
  type ErrorDetail,
  errorBody,
  eventTypeNotFoundError,
  isStorageBusyError,
  notFoundError,
  slotInvalidError,
  storageBusyError,
  VALIDATION_ERROR_MESSAGE,
  validationError,
} from "./errors";
import {
  type EventType,
  findEventType,
  insertEventType,
  listEventTypes,
  validateCreateEventTypeInput,
} from "./eventTypes";
import {
  generateAvailableSlots,
  isValidSlotStart,
  listBookingIntervals,
  validateSlotRangeQuery,
} from "./slots";
import type { StaticFiles } from "./staticFiles";

export interface CreateAppOptions {
  config: HostConfig;
  clock: Clock;
  databasePath: string;
  busyTimeoutMs?: number;
  staticFiles?: StaticFiles | null;
}

const eventTypeSchema = t.Object({
  id: t.String(),
  title: t.String(),
  description: t.String(),
  durationMinutes: Type.Integer(),
});

const bookingSchema = t.Object({
  id: t.String(),
  eventTypeId: t.String(),
  startAt: t.String(),
  endAt: t.String(),
  guestName: t.String(),
  guestEmail: t.String(),
  guestNote: t.Union([t.String(), t.Null()]),
  createdAt: t.String(),
});

const errorEnvelopeSchema = t.Object({
  error: t.Object({
    code: t.String(),
    message: t.String(),
    details: t.Optional(
      t.Array(
        t.Object({
          field: t.String(),
          message: t.String(),
        }),
      ),
    ),
  }),
});

function validationDetails(error: unknown): ErrorDetail[] {
  const all = (
    error as {
      all?: Array<{ path?: string; message?: string }>;
    }
  ).all;

  if (!Array.isArray(all)) {
    return [{ field: "body", message: "Некорректные данные запроса." }];
  }

  const details = all.map((item) => {
    const field =
      (item.path ?? "").replace(/^\//, "").split("/").join(".") || "body";
    return {
      field,
      message: item.message ?? "Некорректное значение.",
    };
  });

  return details.length > 0
    ? details
    : [{ field: "body", message: "Некорректные данные запроса." }];
}

function requireEventType(db: Database, eventTypeId: string): EventType {
  const eventType = findEventType(db, eventTypeId);
  if (!eventType) {
    throw eventTypeNotFoundError();
  }
  return eventType;
}

function isProtectedRequest(method: string, pathname: string): boolean {
  return (
    (method === "POST" && pathname === "/api/event-types") ||
    (method === "GET" && pathname === "/api/host/bookings")
  );
}

export function createApp({
  config,
  clock,
  databasePath,
  busyTimeoutMs,
  staticFiles,
}: CreateAppOptions) {
  const db = openDatabase(databasePath, busyTimeoutMs);
  const authorizeHost = createHostAuthorizer(config.secret, clock);

  const app = new Elysia()
    .decorate("hostConfig", config)
    .decorate("clock", clock)
    .decorate("db", db)
    .use(
      openapi({
        path: "/openapi",
        documentation: {
          info: {
            title: "callMe API",
            version: "1.0.0",
          },
          components: {
            securitySchemes: {
              bearerAuth: {
                type: "http",
                scheme: "bearer",
              },
            },
          },
        },
      }),
    )
    .onRequest(({ request, server }) => {
      // Auth runs before body parsing/validation so malformed protected
      // requests still get 401/429 and count toward the rate limit.
      const pathname = new URL(request.url, "http://localhost").pathname;
      if (isProtectedRequest(request.method, pathname)) {
        authorizeHost(request, server);
      }
    })
    .onError(({ code, error, set }) => {
      if (code === "NOT_FOUND") {
        const notFound = notFoundError();
        set.status = notFound.status;
        return errorBody(notFound.code, notFound.message);
      }
      if (code === "VALIDATION") {
        set.status = 422;
        return errorBody(
          "VALIDATION_ERROR",
          VALIDATION_ERROR_MESSAGE,
          validationDetails(error),
        );
      }
      if (code === "PARSE") {
        set.status = 422;
        return errorBody("VALIDATION_ERROR", "Некорректный формат JSON.", [
          { field: "body", message: "Некорректный JSON." },
        ]);
      }
      if (error instanceof AppError) {
        set.status = error.status;
        return errorBody(error.code, error.message, error.details);
      }
      if (isStorageBusyError(error)) {
        const busy = storageBusyError();
        set.status = busy.status;
        return errorBody(busy.code, busy.message);
      }
      set.status = 500;
      return errorBody("INTERNAL_ERROR", "Внутренняя ошибка сервера.");
    })
    .onStop(() => {
      db.close();
    })
    .get("/", async () => (await staticFiles?.serve("/")) ?? "Hello Elysia", {
      detail: { hide: true },
    })
    .get(
      "/api/host-config",
      ({ hostConfig }) => ({ timezone: hostConfig.timezone }),
      {
        response: {
          200: t.Object({
            timezone: t.String(),
          }),
        },
        detail: {
          operationId: "getHostConfig",
          summary: "Получить конфигурацию Хоста",
          tags: ["Config"],
        },
      },
    )
    .get(
      "/api/event-types",
      ({ db: database }) => ({ items: listEventTypes(database) }),
      {
        response: {
          200: t.Object({
            items: t.Array(eventTypeSchema),
          }),
        },
        detail: {
          operationId: "listEventTypes",
          summary: "Список типов событий",
          tags: ["EventTypes"],
        },
      },
    )
    .get(
      "/api/event-types/:eventTypeId/slots",
      ({ params, query, db: database, hostConfig, clock: appClock }) => {
        const rangeValidation = validateSlotRangeQuery(query);
        if (!rangeValidation.ok) {
          throw validationError(rangeValidation.details);
        }

        const eventType = requireEventType(database, params.eventTypeId);

        return {
          timezone: hostConfig.timezone,
          slots: generateAvailableSlots({
            config: hostConfig,
            clock: appClock,
            durationMinutes: eventType.durationMinutes,
            range: {
              from: rangeValidation.from,
              to: rangeValidation.to,
            },
            bookings: listBookingIntervals(database),
          }),
        };
      },
      {
        params: t.Object({
          eventTypeId: t.String(),
        }),
        query: t.Object({
          from: t.Optional(t.String()),
          to: t.Optional(t.String()),
        }),
        response: {
          200: t.Object({
            timezone: t.String(),
            slots: t.Array(
              t.Object({
                startAt: t.String(),
                endAt: t.String(),
              }),
            ),
          }),
          404: errorEnvelopeSchema,
          422: errorEnvelopeSchema,
        },
        detail: {
          operationId: "listEventTypeSlots",
          summary: "Получить доступные слоты типа события",
          tags: ["Slots"],
        },
      },
    )
    .get(
      "/api/event-types/:eventTypeId",
      ({ params, db: database }) =>
        requireEventType(database, params.eventTypeId),
      {
        params: t.Object({
          eventTypeId: t.String(),
        }),
        response: {
          200: eventTypeSchema,
          404: errorEnvelopeSchema,
        },
        detail: {
          operationId: "getEventType",
          summary: "Получить тип события",
          tags: ["EventTypes"],
        },
      },
    )
    .post(
      "/api/bookings",
      ({ body, db: database, hostConfig, clock: appClock, set }) => {
        const validation = validateCreateBookingInput(body);
        if (!validation.ok) {
          throw validationError(validation.details);
        }

        const eventType = requireEventType(
          database,
          validation.value.eventTypeId,
        );

        if (
          !isValidSlotStart({
            config: hostConfig,
            clock: appClock,
            durationMinutes: eventType.durationMinutes,
            startAtMs: validation.value.startAtMs,
          })
        ) {
          throw slotInvalidError();
        }

        const created = insertBooking(database, appClock, {
          ...validation.value,
          durationMinutes: eventType.durationMinutes,
        });
        set.status = 201;
        return created;
      },
      {
        body: t.Object({
          eventTypeId: t.String(),
          startAt: t.String(),
          guestName: t.String(),
          guestEmail: t.String(),
          guestNote: t.Optional(t.String()),
        }),
        response: {
          201: bookingSchema,
          404: errorEnvelopeSchema,
          409: errorEnvelopeSchema,
          422: errorEnvelopeSchema,
          503: errorEnvelopeSchema,
        },
        detail: {
          operationId: "createBooking",
          summary: "Создать бронирование",
          tags: ["Bookings"],
        },
      },
    )
    .get(
      "/api/host/bookings",
      ({ db: database, clock: appClock }) => ({
        items: listUpcomingBookings(database, appClock),
      }),
      {
        response: {
          200: t.Object({
            items: t.Array(bookingSchema),
          }),
          401: errorEnvelopeSchema,
          429: errorEnvelopeSchema,
          503: errorEnvelopeSchema,
        },
        detail: {
          operationId: "listUpcomingBookings",
          summary: "Список предстоящих бронирований",
          tags: ["Bookings"],
          security: [{ bearerAuth: [] }],
        },
      },
    )
    .post(
      "/api/event-types",
      ({ body, db: database, clock: appClock, set }) => {
        const validation = validateCreateEventTypeInput(body);
        if (!validation.ok) {
          throw validationError(validation.details);
        }

        const created = insertEventType(database, appClock, validation.value);
        set.status = 201;
        return created;
      },
      {
        body: t.Object({
          title: t.String(),
          description: t.Optional(t.String()),
          durationMinutes: Type.Integer(),
        }),
        response: {
          201: eventTypeSchema,
          401: errorEnvelopeSchema,
          422: errorEnvelopeSchema,
          429: errorEnvelopeSchema,
        },
        detail: {
          operationId: "createEventType",
          summary: "Создать тип события",
          tags: ["EventTypes"],
          security: [{ bearerAuth: [] }],
        },
      },
    );

  if (staticFiles) {
    app.get("/*", async ({ request }) => {
      const pathname = new URL(request.url, "http://localhost").pathname;
      if (pathname === "/api" || pathname.startsWith("/api/")) {
        throw notFoundError();
      }
      const response = await staticFiles.serve(pathname);
      if (!response) {
        throw notFoundError();
      }
      return response;
    });
  }

  return app;
}
