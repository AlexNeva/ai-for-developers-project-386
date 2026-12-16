import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { systemClock } from "./clock";
import { createStaticFiles } from "./staticFiles";
import { cleanupTempDirs, createTestApp, request } from "./testHarness";

afterEach(() => {
  cleanupTempDirs();
});

describe("createApp", () => {
  test("returns 200 and Hello Elysia on GET /", async () => {
    const { app } = createTestApp();

    const response = await request(app, "/");

    expect(response.status).toBe(200);
    expect(await response.text()).toBe("Hello Elysia");
  });

  test("serves the frontend build and SPA routes when static files are configured", async () => {
    const dist = mkdtempSync(join(tmpdir(), "callme-dist-"));
    try {
      writeFileSync(
        join(dist, "index.html"),
        "<!doctype html><div id=root></div>",
      );
      mkdirSync(join(dist, "assets"));
      writeFileSync(join(dist, "assets", "app.js"), "console.log('ok')");

      const staticFiles = createStaticFiles(dist);
      expect(staticFiles).not.toBeNull();
      const { app } = createTestApp({ staticFiles });

      const root = await request(app, "/");
      expect(root.status).toBe(200);
      expect(root.headers.get("content-type")).toContain("text/html");
      expect(await root.text()).toContain("<div id=root>");

      const asset = await request(app, "/assets/app.js");
      expect(asset.status).toBe(200);
      expect(await asset.text()).toBe("console.log('ok')");

      const spaRoute = await request(app, "/book/example");
      expect(spaRoute.status).toBe(200);
      expect(await spaRoute.text()).toContain("<div id=root>");

      for (const path of [
        "/assets/missing.js",
        "/../package.json",
        "/api/unknown",
      ]) {
        const response = await request(app, path);
        expect(response.status).toBe(404);
        const body = (await response.json()) as {
          error: { code: string };
        };
        expect(body.error.code).toBe("NOT_FOUND");
      }

      const openapi = await request(app, "/openapi/json");
      expect(openapi.status).toBe(200);
    } finally {
      rmSync(dist, { recursive: true, force: true });
    }
  });

  test("returns unified NOT_FOUND envelope for unknown routes", async () => {
    const { app } = createTestApp();

    for (const path of ["/does-not-exist", "/api/unknown"]) {
      const response = await request(app, path);

      expect(response.status).toBe(404);
      const body = (await response.json()) as {
        error: { code: string; message: string };
      };
      expect(body.error.code).toBe("NOT_FOUND");
      expect(body.error.message.length).toBeGreaterThan(0);
    }
  });

  test("serves the OpenAPI spec", async () => {
    const { app } = createTestApp();

    const response = await request(app, "/openapi/json");

    expect(response.status).toBe(200);
    const spec = (await response.json()) as { openapi: string };
    expect(spec.openapi).toStartWith("3.");
  });

  test("opens and migrates the SQLite database at the injected path", async () => {
    const { app, databasePath } = createTestApp({ clock: systemClock });

    const response = await request(app, "/");
    expect(response.status).toBe(200);
    expect(existsSync(databasePath)).toBe(true);

    const db = new Database(databasePath);
    try {
      const journalMode = db.query("PRAGMA journal_mode").get() as {
        journal_mode: string;
      };
      const versions = db
        .query("SELECT version FROM schema_migrations")
        .all() as Array<{ version: number }>;

      expect(journalMode.journal_mode).toBe("wal");
      expect(versions).toEqual([{ version: 1 }]);
    } finally {
      db.close();
    }
  });
});
