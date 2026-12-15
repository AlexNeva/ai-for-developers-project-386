import { openapi } from "@elysia/openapi";
import { Elysia } from "elysia";

export const app = new Elysia()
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
  .get("/", () => "Hello Elysia", { detail: { hide: true } });
