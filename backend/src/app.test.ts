import { describe, expect, test } from "bun:test";
import { app } from "./app";

describe("GET /", () => {
  test("returns 200 and Hello Elysia", async () => {
    const response = await app.handle(new Request("http://localhost/"));

    expect(response.status).toBe(200);
    expect(await response.text()).toBe("Hello Elysia");
  });

  test("returns 404 for unknown route", async () => {
    const response = await app.handle(
      new Request("http://localhost/does-not-exist"),
    );

    expect(response.status).toBe(404);
  });

  test("serves the OpenAPI spec", async () => {
    const response = await app.handle(
      new Request("http://localhost/openapi/json"),
    );

    expect(response.status).toBe(200);
    const spec = (await response.json()) as { openapi: string };
    expect(spec.openapi).toStartWith("3.");
  });
});
