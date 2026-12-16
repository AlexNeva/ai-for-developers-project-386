import { openapi } from "@elysia/openapi";
import { Elysia } from "elysia";
import type { Clock } from "./clock";
import type { HostConfig } from "./config";
import { openDatabase } from "./database";
import { AppError, errorBody } from "./errors";

export interface CreateAppOptions {
  config: HostConfig;
  clock: Clock;
  databasePath: string;
}

export function createApp({ config, clock, databasePath }: CreateAppOptions) {
  const db = openDatabase(databasePath);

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
        },
      }),
    )
    .onError(({ code, error, set }) => {
      if (code === "NOT_FOUND") {
        set.status = 404;
        return errorBody("NOT_FOUND", "Маршрут не найден.");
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
    .get("/", () => "Hello Elysia", { detail: { hide: true } });
}
