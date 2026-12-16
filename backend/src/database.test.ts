import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase } from "./database";

const tempDirs: string[] = [];

function tempDatabasePath(): string {
  const dir = mkdtempSync(join(tmpdir(), "callme-db-test-"));
  tempDirs.push(dir);
  return join(dir, "nested", "callme.sqlite");
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("openDatabase", () => {
  test("creates missing parent directories and applies connection PRAGMAs", () => {
    const path = tempDatabasePath();
    const db = openDatabase(path);

    try {
      expect(existsSync(path)).toBe(true);

      const busyTimeout = db.query("PRAGMA busy_timeout").get() as {
        timeout: number;
      };
      const journalMode = db.query("PRAGMA journal_mode").get() as {
        journal_mode: string;
      };
      const foreignKeys = db.query("PRAGMA foreign_keys").get() as {
        foreign_keys: number;
      };

      expect(busyTimeout.timeout).toBe(5000);
      expect(journalMode.journal_mode).toBe("wal");
      expect(foreignKeys.foreign_keys).toBe(1);
    } finally {
      db.close();
    }
  });

  test("applies migrations and is idempotent across reopens", () => {
    const path = tempDatabasePath();
    let db = openDatabase(path);

    try {
      const versions = db
        .query("SELECT version FROM schema_migrations ORDER BY version")
        .all() as Array<{ version: number }>;
      expect(versions.map((row) => row.version)).toEqual([1]);

      const tables = db
        .query("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all() as Array<{ name: string }>;
      const tableNames = tables.map((row) => row.name);
      expect(tableNames).toContain("event_types");
      expect(tableNames).toContain("bookings");

      const triggers = db
        .query("SELECT name FROM sqlite_master WHERE type = 'trigger'")
        .all() as Array<{ name: string }>;
      expect(triggers.map((row) => row.name)).toContain("booking_no_overlap");
    } finally {
      db.close();
    }

    db = openDatabase(path);
    try {
      const versions = db
        .query("SELECT version FROM schema_migrations")
        .all() as Array<{ version: number }>;
      expect(versions).toEqual([{ version: 1 }]);
    } finally {
      db.close();
    }
  });

  test("works with multiple connections on the same temporary file", () => {
    const path = tempDatabasePath();
    const first = openDatabase(path);
    const second = openDatabase(path);

    try {
      first.run(
        "INSERT INTO event_types (id, title, description, duration_minutes, created_at) VALUES (?, ?, ?, ?, ?)",
        ["event-1", "Call", "", 30, "2026-12-16T10:00:00.000Z"],
      );

      const row = second
        .query("SELECT id, title FROM event_types WHERE id = ?")
        .get("event-1");
      expect(row).toEqual({ id: "event-1", title: "Call" });

      second.run(
        "INSERT INTO bookings (id, event_type_id, start_at, end_at, guest_name, guest_email, guest_note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        [
          "booking-1",
          "event-1",
          "2026-12-17T12:00:00.000Z",
          "2026-12-17T12:30:00.000Z",
          "Guest",
          "guest@example.com",
          null,
          "2026-12-16T10:00:00.000Z",
        ],
      );

      first.run(
        "INSERT INTO bookings (id, event_type_id, start_at, end_at, guest_name, guest_email, guest_note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        [
          "booking-2",
          "event-1",
          "2026-12-17T12:30:00.000Z",
          "2026-12-17T13:00:00.000Z",
          "Guest 2",
          "guest2@example.com",
          null,
          "2026-12-16T10:00:00.000Z",
        ],
      );

      expect(() =>
        second.run(
          "INSERT INTO bookings (id, event_type_id, start_at, end_at, guest_name, guest_email, guest_note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
          [
            "booking-3",
            "event-1",
            "2026-12-17T12:15:00.000Z",
            "2026-12-17T12:45:00.000Z",
            "Guest 3",
            "guest3@example.com",
            null,
            "2026-12-16T10:00:00.000Z",
          ],
        ),
      ).toThrow("BOOKING_OVERLAP");
    } finally {
      first.close();
      second.close();
    }
  });
});
