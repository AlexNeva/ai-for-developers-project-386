import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "./app";
import { type Clock, systemClock } from "./clock";
import { defaultWorkingHours } from "./config";

const tempDirs: string[] = [];
const secret = "s".repeat(32);

const fixedClock: Clock = {
  now: () => new Date("2026-12-16T09:55:00.000Z"),
};

function createTestApp(clock: Clock = fixedClock) {
  const dir = mkdtempSync(join(tmpdir(), "callme-app-test-"));
  tempDirs.push(dir);
  const databasePath = join(dir, "callme.sqlite");
  const app = createApp({
    config: {
      timezone: "Europe/Moscow",
      workingHours: defaultWorkingHours(),
      secret,
    },
    clock,
    databasePath,
  });
  return { app, databasePath };
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("createApp", () => {
  test("returns 200 and Hello Elysia on GET /", async () => {
    const { app } = createTestApp();

    const response = await app.handle(new Request("http://localhost/"));

    expect(response.status).toBe(200);
    expect(await response.text()).toBe("Hello Elysia");
  });

  test("returns unified NOT_FOUND envelope for unknown routes", async () => {
    const { app } = createTestApp();

    for (const path of ["/does-not-exist", "/api/unknown"]) {
      const response = await app.handle(new Request(`http://localhost${path}`));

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

    const response = await app.handle(
      new Request("http://localhost/openapi/json"),
    );

    expect(response.status).toBe(200);
    const spec = (await response.json()) as { openapi: string };
    expect(spec.openapi).toStartWith("3.");
  });

  test("opens and migrates the SQLite database at the injected path", async () => {
    const { app, databasePath } = createTestApp(systemClock);

    const response = await app.handle(new Request("http://localhost/"));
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
