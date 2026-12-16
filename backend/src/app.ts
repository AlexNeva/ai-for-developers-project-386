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
import { AppError, type ErrorDetail, errorBody } from "./errors";
import {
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

export interface CreateAppOptions {
  config: HostConfig;
  clock: Clock;
  databasePath: string;
  busyTimeoutMs?: number;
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

export function createApp({
  config,
  clock,
  databasePath,
  busyTimeoutMs,
}: CreateAppOptions) {
  const db = openDatabase(databasePath, busyTimeoutMs);
  const authorizeHost = createHostAuthorizer(config.secret, clock);

  return new Elysia()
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
    .onError(({ code, error, set }) => {
      if (code === "NOT_FOUND") {
        set.status = 404;
        return errorBody("NOT_FOUND", "Маршрут не найден.");
      }
      if (code === "VALIDATION") {
        set.status = 422;
        return errorBody(
          "VALIDATION_ERROR",
          "Проверьте корректность полей запроса.",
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
      set.status = 500;
      return errorBody("INTERNAL_ERROR", "Внутренняя ошибка сервера.");
    })
    .onStop(() => {
      db.close();
    })
    .get("/", () => "Hello Elysia", { detail: { hide: true } })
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
          throw new AppError(
            422,
            "VALIDATION_ERROR",
            "Проверьте корректность полей запроса.",
            rangeValidation.details,
          );
        }

        const eventType = findEventType(database, params.eventTypeId);
        if (!eventType) {
          throw new AppError(
            404,
            "EVENT_TYPE_NOT_FOUND",
            "Тип события не найден.",
          );
        }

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
      ({ params, db: database }) => {
        const eventType = findEventType(database, params.eventTypeId);
        if (!eventType) {
          throw new AppError(
            404,
            "EVENT_TYPE_NOT_FOUND",
            "Тип события не найден.",
          );
        }
        return eventType;
      },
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
          throw new AppError(
            422,
            "VALIDATION_ERROR",
            "Проверьте корректность полей запроса.",
            validation.details,
          );
        }

        const eventType = findEventType(database, validation.value.eventTypeId);
        if (!eventType) {
          throw new AppError(
            404,
            "EVENT_TYPE_NOT_FOUND",
            "Тип события не найден.",
          );
        }

        if (
          !isValidSlotStart({
            config: hostConfig,
            clock: appClock,
            durationMinutes: eventType.durationMinutes,
            startAtMs: validation.value.startAtMs,
          })
        ) {
          throw new AppError(
            422,
            "SLOT_INVALID",
            "Выбранное время недоступно для бронирования.",
          );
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
        transform({ request, server }) {
          authorizeHost(request, server);
        },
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
          throw new AppError(
            422,
            "VALIDATION_ERROR",
            "Проверьте корректность полей запроса.",
            validation.details,
          );
        }

        const created = insertEventType(database, appClock, validation.value);
        set.status = 201;
        return created;
      },
      {
        transform({ request, server }) {
          authorizeHost(request, server);
        },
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
}
