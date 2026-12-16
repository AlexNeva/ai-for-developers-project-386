import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { applyMigrations } from "./migrations";

export const BUSY_TIMEOUT_MS = 5000;

function ensureParentDirectory(databasePath: string): void {
  if (databasePath === ":memory:" || databasePath.length === 0) {
    return;
  }

  const parent = dirname(databasePath);
  if (parent.length > 0 && parent !== ".") {
    mkdirSync(parent, { recursive: true });
  }
}

export function openDatabase(
  databasePath: string,
  busyTimeoutMs: number = BUSY_TIMEOUT_MS,
): Database {
  ensureParentDirectory(databasePath);

  const db = new Database(databasePath, { create: true });

  try {
    db.run(`PRAGMA busy_timeout = ${busyTimeoutMs}`);
    db.run("PRAGMA journal_mode = WAL");
    db.run("PRAGMA foreign_keys = ON");
    applyMigrations(db);
  } catch (error) {
    db.close();
    throw error;
  }

  return db;
}
