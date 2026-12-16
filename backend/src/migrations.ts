import type { Database } from "bun:sqlite";

export interface Migration {
  version: number;
  statements: string[];
}

export const migrations: Migration[] = [
  {
    version: 1,
    statements: [
      `CREATE TABLE event_types (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        duration_minutes INTEGER NOT NULL,
        created_at TEXT NOT NULL
      )`,
      `CREATE INDEX idx_event_types_created_at_id
        ON event_types (created_at, id)`,
      `CREATE TABLE bookings (
        id TEXT PRIMARY KEY,
        event_type_id TEXT NOT NULL REFERENCES event_types (id),
        start_at TEXT NOT NULL,
        end_at TEXT NOT NULL,
        guest_name TEXT NOT NULL,
        guest_email TEXT NOT NULL,
        guest_note TEXT,
        created_at TEXT NOT NULL
      )`,
      `CREATE INDEX idx_bookings_start_at_end_at
        ON bookings (start_at, end_at)`,
      `CREATE TRIGGER booking_no_overlap
        BEFORE INSERT ON bookings
        FOR EACH ROW
        WHEN EXISTS (
          SELECT 1
            FROM bookings
           WHERE start_at < NEW.end_at
             AND end_at > NEW.start_at
        )
        BEGIN
          SELECT RAISE(ABORT, 'BOOKING_OVERLAP');
        END`,
    ],
  },
];

export function applyMigrations(db: Database): void {
  db.run(
    "CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY)",
  );

  const appliedRows = db
    .query("SELECT version FROM schema_migrations")
    .all() as Array<{ version: number }>;
  const applied = new Set(appliedRows.map((row) => row.version));
  const pending = migrations.filter(
    (migration) => !applied.has(migration.version),
  );

  if (pending.length === 0) {
    return;
  }

  const migrate = db.transaction((items: Migration[]) => {
    for (const migration of items) {
      for (const statement of migration.statements) {
        db.run(statement);
      }
      db.run("INSERT INTO schema_migrations (version) VALUES (?)", [
        migration.version,
      ]);
    }
  });

  migrate.immediate(pending);
}
