# Хранилище и атомарная защита от пересечений Бронирований в стеке Bun/Elysia

**Issue:** #4 — «Хранилище и атомарная защита от пересечений Бронирований в стеке Bun/Elysia»
**Контекст:** Bun 1.4.5, Elysia, `backend/`; один заранее настроенный Host; гости без аутентификации; Бронирование хранит `eventTypeId`, интервал `[startAt, endAt)`, данные гостя, `createdAt`, без статуса. Спецификация должна зафиксировать механизм хранения и механизм атомарной защиты от пересечений.

## Краткий вывод

Для MVP в текущем стеке рекомендуется **`bun:sqlite` с файлом БД на локальной файловой системе Host** и следующим механизмом атомарности:

1. **Транзакция `BEGIN IMMEDIATE`** (в `bun:sqlite` — `db.transaction(...).immediate()`) вокруг операции «проверить пересечение → вставить Бронирование»; тело транзакции строго синхронное, без `await`.
2. Настройки соединения: **`PRAGMA busy_timeout = <ms>`** (до 5–10 секунд), **`PRAGMA journal_mode = WAL`**, при необходимости **`PRAGMA synchronous = NORMAL`**; `PRAGMA foreign_keys = ON`, если используются внешние ключи.
3. Дополнительно (рекомендуется как страховка инварианта на уровне БД) — **`BEFORE INSERT` триггер** с `WHEN EXISTS (...)` и `SELECT RAISE(ABORT, 'BOOKING_OVERLAP')`. В SQLite нет `EXCLUDE`-ограничений, поэтому триггер — ближайший аналог декларативной проверки пересечений.

Это гарантирует отсутствие двух пересекающихся Бронирований при **одном или нескольких процессах/соединениях на одной машине**, при условии, что файл БД лежит на локальной ФС (не сетевой), а все записи идут через `BEGIN IMMEDIATE` с ненулевым `busy_timeout`. SQLite сериализует писателей: одновременно писать может только одно соединение, а транзакции SQLite изолированы как `SERIALIZABLE` ([SQLite Isolation](https://sqlite.org/isolation.html)).

**PostgreSQL** с ограничением `EXCLUDE USING gist (event_type_id WITH =, during WITH &&)` (через `btree_gist`) или `UNIQUE (... WITHOUT OVERLAPS)` в PostgreSQL 18+ даёт декларативную защиту от пересечений на уровне БД ([PostgreSQL: Exclusion Constraints](https://www.postgresql.org/docs/current/ddl-constraints.html#DDL-CONSTRAINTS-EXCLUSION), [PostgreSQL: Range Constraints](https://www.postgresql.org/docs/current/rangetypes.html#RANGETYPES-CONSTRAINT), [PostgreSQL: CREATE TABLE](https://www.postgresql.org/docs/current/sql-createtable.html#SQL-CREATETABLE-EXCLUDE)), но требует отдельного серверного процесса, драйвера, пула соединений, провижининга и бэкапов. В текущем репозитории нет ни PostgreSQL-сервера в `mise.toml`, ни PG-драйвера в `backend/package.json` — для MVP на одном Host это неоправданное усложнение. Переход на PostgreSQL имеет смысл при необходимости нескольких Host/экземпляров приложения или существенно большей конкурентной записи.

---

## 1. Что уже есть в стеке

- Backend — Elysia на Bun 1.4.5 (`mise.toml`: `bun = "1.4.5"`); в `backend/package.json` только `elysia` и `@elysia/openapi`. Драйвера БД и PostgreSQL в зависимостях нет.
- `bun:sqlite` — встроенный нативный драйвер SQLite в Bun, не требующий внешней зависимости или отдельного сервиса ([Bun: SQLite](https://bun.com/docs/runtime/sqlite)).
- Bun реализует SQLite-драйвер с синхронным API ([Bun: SQLite](https://bun.com/docs/runtime/sqlite)); на macOS Bun использует системную сборку SQLite, на Linux/Windows — статически слинкованную ([Bun: SQLite — macOS note](https://bun.com/docs/runtime/sqlite)).

## 2. `bun:sqlite`: транзакции и настройки

### 2.1. Транзакции

`db.transaction(fn)` возвращает функцию, которая автоматически начинает транзакцию при вызове, коммитит её при успешном возврате и откатывает при исключении; исключение пробрасывается вызывающему коду ([Bun: SQLite — Transactions](https://bun.com/docs/runtime/sqlite)).

Ключевые свойства:

- **Функция обязана быть синхронной.** Если передать `async`-функцию, она вернёт промис на первом `await`, и всё после `await` выполнится уже вне транзакции; ошибка там не откатит изменения ([Bun: SQLite — Transactions](https://bun.com/docs/runtime/sqlite)).
- Вложенные вызовы транзакционных функций используют `SAVEPOINT` ([Bun: SQLite — Transactions](https://bun.com/docs/runtime/sqlite), [SQLite: Savepoints](https://sqlite.org/lang_savepoint.html)).
- Есть варианты `deferred`, `immediate`, `exclusive`: обычный вызов использует `BEGIN` (deferred), `.immediate()` — `BEGIN IMMEDIATE`, `.exclusive()` — `BEGIN EXCLUSIVE` ([Bun: SQLite — Transactions](https://bun.com/docs/runtime/sqlite)).
- Конструктор `Database` в Bun 1.4.5 не имеет опции `timeout`/`busyTimeout`; доступные опции — `readonly`, `create`, `readwrite`, `safeIntegers`, `strict` ([Bun: SQLite — Reference](https://bun.com/docs/runtime/sqlite)). Поэтому `busy_timeout` задаётся через `PRAGMA busy_timeout = <ms>` ([SQLite: PRAGMA busy_timeout](https://sqlite.org/pragma.html#pragma_busy_timeout)). В локальной проверке на Bun 1.4.5 значение `PRAGMA busy_timeout` по умолчанию равно `0`.

### 2.2. WAL и `synchronous`

Bun рекомендует включать WAL для большинства приложений:

```ts
db.run("PRAGMA journal_mode = WAL;");
```

([Bun: SQLite — WAL mode](https://bun.com/docs/runtime/sqlite); [SQLite: Write-Ahead Logging](https://sqlite.org/wal.html))

Режим WAL сохраняется в самом файле БД: если его включили один раз, после перезапуска БД остаётся в WAL; режим действует на все соединения к этому файлу ([SQLite: WAL — Persistence](https://sqlite.org/wal.html#persistence_of_wal_mode)).

`PRAGMA synchronous = NORMAL` ускоряет коммиты: синхронизация WAL происходит на чекпоинтах, а не на каждом коммите; при потере питания возможна потеря последних коммитов, но не повреждение БД ([Bun: SQLite — WAL mode](https://bun.com/docs/runtime/sqlite), [SQLite: WAL — Performance Considerations](https://sqlite.org/wal.html)). Если нужна полная durability каждого коммита — оставляйте `FULL` (значение по умолчанию `2`); это осознанный компромисс для спецификации.

### 2.3. `busy_timeout`

`PRAGMA busy_timeout = milliseconds` устанавливает busy-handler соединения: при блокировке SQLite спит и повторяет попытки, суммарно не менее указанного времени, после чего возвращает `SQLITE_BUSY` ([SQLite: PRAGMA busy_timeout](https://sqlite.org/pragma.html#pragma_busy_timeout), [SQLite: sqlite3_busy_timeout](https://sqlite.org/c3ref/busy_timeout.html)). Максимальное значение — 2147483647 мс ([SQLite: PRAGMA busy_timeout](https://sqlite.org/pragma.html#pragma_busy_timeout)).

Практическое следствие: без явного `busy_timeout` (по умолчанию `0`) второй писатель сразу получает `SQLITE_BUSY`; с `busy_timeout = 5000` он ждёт освобождения блокировки и завершает операцию, если первый писатель уложился в таймаут.

## 3. Гарантии конкурентности SQLite

### 3.1. Один писатель, `SERIALIZABLE`

SQLite поддерживает несколько одновременных читателей, но **только одну транзакцию записи одновременно**; писатели выполняются по очереди с помощью блокировок ([SQLite: Transactions — Read vs Write](https://sqlite.org/lang_transaction.html#read_transactions_versus_write_transactions), [SQLite: Isolation](https://sqlite.org/isolation.html)). Все транзакции SQLite показывают изоляцию `SERIALIZABLE`; изменения одного соединения не видны другим до коммита ([SQLite: Isolation — Summary](https://sqlite.org/isolation.html)).

В WAL-режиме читатели и писатель не блокируют друг друга, но **писатель по-прежнему может быть только один** ([SQLite: WAL — Concurrency](https://sqlite.org/wal.html#concurrency)). Читатель в WAL видит снимок (snapshot) на момент начала своей read-транзакции ([SQLite: Isolation — WAL](https://sqlite.org/isolation.html)).

### 3.2. `DEFERRED` vs `IMMEDIATE` — почему это важно

По умолчанию транзакция `DEFERRED`: она не начинает write-транзакцию до первого доступа, а если первым выполняется `SELECT`, стартует read-транзакция; последующая запись пытается повысить её до write-транзакции. Если другое соединение уже изменило БД, повышение невозможно и запрос завершается ошибкой `SQLITE_BUSY` (в WAL — `SQLITE_BUSY_SNAPSHOT`) ([SQLite: DEFERRED, IMMEDIATE, EXCLUSIVE](https://sqlite.org/lang_transaction.html#deferred_immediate_and_exclusive_transactions), [SQLite: Isolation — WAL example](https://sqlite.org/isolation.html), [SQLite: SQLITE_BUSY_SNAPSHOT](https://sqlite.org/rescode.html#busy_snapshot)).

`BEGIN IMMEDIATE`, наоборот, **сразу начинает write-транзакцию** и может вернуть `SQLITE_BUSY`, только если другой писатель уже активен. Если `BEGIN IMMEDIATE` прошёл успешно, SQLite гарантирует, что ни одна последующая операция в этой транзакции до `COMMIT` не вернёт `SQLITE_BUSY` ([SQLite: DEFERRED, IMMEDIATE, EXCLUSIVE](https://sqlite.org/lang_transaction.html#deferred_immediate_and_exclusive_transactions), [SQLite: SQLITE_BUSY](https://sqlite.org/rescode.html#busy), [SQLite: Isolation — WAL example](https://sqlite.org/isolation.html)).

Это и есть основа атомарности «проверить и вставить»: `BEGIN IMMEDIATE` получает эксклюзивное право на запись до чтения, поэтому последующий `SELECT` видит актуальное зафиксированное состояние, а другое соединение не может вклиниться со своим `INSERT` до нашего `COMMIT`.

### 3.3. WAL: ограничения и «подводные камни»

- **Только одна машина:** WAL не работает на сетевых файловых системах, так как требует общей памяти между процессами; все процессы должны быть на одном компьютере ([SQLite: WAL — Advantages/Disadvantages](https://sqlite.org/wal.html)).
- SQLite использует POSIX advisory locks (на Unix) для файловых блокировок; на NFS и многих сетевых ФС они ненадёжны/не реализованы, и SQLite прямо не рекомендует хранить БД на сетевой ФС ([SQLite: Locking — How To Corrupt](https://sqlite.org/lockingv3.html#how_to_corrupt)).
- В WAL-режиме возможны редкие `SQLITE_BUSY`: при закрытии последнего соединения, при recovery после краша, при exclusive locking mode другого соединения ([SQLite: WAL — Sometimes Queries Return SQLITE_BUSY](https://sqlite.org/wal.html#sometimes_queries_return_sqlite_busy_in_wal_mode)).
- В WAL есть sidecar-файлы `-wal` и `-shm`; WAL-файл является частью постоянного состояния БД, его нельзя отделять от файла БД при копировании/переносе, иначе можно потерять транзакции или повредить БД ([SQLite: WAL — The WAL File](https://sqlite.org/wal.html#the_wal_file)).
- В документации SQLite зафиксирован WAL-reset bug, который мог приводить к повреждению при двух и более соединениях в WAL, пишущих/делающих checkpoint одновременно; он исправлен в SQLite 3.51.3 (и бэкпортах 3.44.6, 3.50.7) ([SQLite: WAL — The WAL-Reset Bug](https://sqlite.org/wal.html)). Практическая оговорка: убедиться, что используемая сборка SQLite >= 3.51.3 (в локальной проверке на macOS через Bun 1.4.5 была SQLite 3.54.0).

## 4. Можно ли сделать «проверить пересечение и вставить» атомарно в SQLite?

### 4.1. Чего в SQLite нет

В SQLite нет exclusion-ограничений (`EXCLUDE`) — `CREATE TABLE` поддерживает `UNIQUE`, `NOT NULL`, `CHECK`, `PRIMARY KEY` и `FOREIGN KEY` ([SQLite: CREATE TABLE](https://sqlite.org/lang_createtable.html)). `CHECK` не может содержать подзапрос ([SQLite: CHECK constraints](https://sqlite.org/lang_createtable.html#check_constraints)), поэтому выразить «нет другой строки с пересекающимся интервалом» через `CHECK` нельзя. `UNIQUE` также не выражает пересечение интервалов (он проверяет только равенство кортежей значений).

### 4.2. Вариант A: прикладная транзакция `BEGIN IMMEDIATE` + SELECT + INSERT

Схема:

```ts
const createBooking = db.transaction((input: CreateBookingInput) => {
  const conflict = db
    .query(
      `SELECT 1 AS found
         FROM booking
        WHERE event_type_id = ?
          AND start_at < ?
          AND end_at > ?
        LIMIT 1`,
    )
    .get(input.eventTypeId, input.endAt, input.startAt);

  if (conflict) {
    return { ok: false as const, reason: "overlap" as const };
  }

  const row = db
    .query(
      `INSERT INTO booking (event_type_id, start_at, end_at, guest_name, guest_email, created_at)
       VALUES (?, ?, ?, ?, ?, ?)
       RETURNING id`,
    )
    .get(
      input.eventTypeId,
      input.startAt,
      input.endAt,
      input.guestName,
      input.guestEmail,
      new Date().toISOString(),
    );

  return { ok: true as const, booking: row };
});

const result = createBooking.immediate(input);
```

**Почему это атомарно:**

- `.immediate()` выполняет `BEGIN IMMEDIATE`: если другой писатель активен, вызов ждёт в пределах `busy_timeout` или падает с `SQLITE_BUSY`; после успешного начала транзакции другие писатели не могут начать запись до `COMMIT`/`ROLLBACK` ([SQLite: Transactions](https://sqlite.org/lang_transaction.html#deferred_immediate_and_exclusive_transactions), [SQLite: Isolation](https://sqlite.org/isolation.html)).
- Транзакции SQLite `SERIALIZABLE`, запись сериализована, поэтому `SELECT` и `INSERT` внутри одной транзакции не могут перемежаться с записью другого соединения ([SQLite: Isolation](https://sqlite.org/isolation.html)).
- `db.transaction` коммитит при возврате и откатывает при исключении ([Bun: SQLite — Transactions](https://bun.com/docs/runtime/sqlite)).
- Условие пересечения для полуоткрытых интервалов `[startAt, endAt)` с одинаковым `eventTypeId`: `start_at < NEW.end_at AND end_at > NEW.start_at`. Касающиеся границы (`end_at == start_at`) не считаются пересечением.

**Почему важна синхронность и `.immediate()`:**

- В одном процессе Bun обработчики выполняются в одном потоке событий; синхронное тело `bun:sqlite`-транзакции не прерывается другим HTTP-запросом, потому что JS-код выполняется до завершения текущего синхронного блока (run-to-completion) ([MDN: Event loop — Run-to-completion](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Event_loop#run-to-completion), [Bun: SQLite — synchronous API](https://bun.com/docs/runtime/sqlite)). Если между проверкой и вставкой поставить `await`, другой запрос может вклиниться — этого делать нельзя; `bun:sqlite` прямо предупреждает, что асинхронная функция завершает транзакцию на первом `await` ([Bun: SQLite — Transactions warning](https://bun.com/docs/runtime/sqlite)).
- Даже внутри одного процесса несколько соединений (например, несколько Worker-потоков, каждый со своим `Database`) или другой процесс используют файловые блокировки SQLite; здесь `.immediate()` + `busy_timeout` обязательны. `Worker` в Bun — отдельный поток ([Bun: Workers](https://bun.com/docs/runtime/workers)).
- При использовании обычного `db.transaction(...)` (deferred) из нескольких процессов возможен не дубль брони, а ошибка `SQLITE_BUSY_SNAPSHOT` на этапе `INSERT` после чтения старого снапшота — что тоже ломает сценарий и требует ретрая. `BEGIN IMMEDIATE` устраняет эту проблему ([SQLite: Isolation — WAL example](https://sqlite.org/isolation.html), [SQLite: SQLITE_BUSY_SNAPSHOT](https://sqlite.org/rescode.html#busy_snapshot)).

### 4.3. Вариант B: триггер `BEFORE INSERT` как инвариант БД

Дополнительно (или как единственный DB-level барьер) можно объявить триггер:

```sql
CREATE TRIGGER booking_no_overlap
BEFORE INSERT ON booking
FOR EACH ROW
WHEN EXISTS (
  SELECT 1
    FROM booking
   WHERE event_type_id = NEW.event_type_id
     AND start_at < NEW.end_at
     AND end_at > NEW.start_at
)
BEGIN
  SELECT RAISE(ABORT, 'BOOKING_OVERLAP');
END;
```

Триггеры в SQLite выполняются для каждой строки; `RAISE(ABORT, ...)` в `BEFORE`-триггере прерывает инструкцию и возвращает приложению `SQLITE_CONSTRAINT` с указанным сообщением ([SQLite: CREATE TRIGGER](https://sqlite.org/lang_createtrigger.html), [SQLite: RAISE](https://sqlite.org/lang_createtrigger.html#the_raise_function), [SQLite: SQLITE_CONSTRAINT_TRIGGER](https://sqlite.org/rescode.html#constraint_trigger)). В локальной проверке вставка пересекающейся брони через `bun:sqlite` дала `SQLITE_CONSTRAINT_TRIGGER` (`errno 1811`, `message = "BOOKING_OVERLAP"`), а касающиеся интервалы `[0,10)` и `[10,20)` вставились успешно.

Преимущество триггера: инвариант «нет пересечений» защищён на уровне БД, даже если будущий код забудет проверку или транзакцию. Триггер выполняется в рамках инструкции `INSERT`, которая сама берёт write-блокировку; при одном писателе SQLite проверка и вставка атомарны ([SQLite: Isolation](https://sqlite.org/isolation.html), [SQLite: CREATE TRIGGER](https://sqlite.org/lang_createtrigger.html)). Ограничения:

- Триггер на `INSERT` не защищает от пересечения при будущих `UPDATE` Бронирования (сейчас статуса и обновлений в модели нет, но если появятся — нужен `BEFORE UPDATE`).
- Ошибка триггера приходит как `SQLITE_CONSTRAINT_TRIGGER`; приложение должно распознать её и вернуть 409/конфликт, а не 500 ([SQLite: Result Codes](https://sqlite.org/rescode.html#constraint_trigger)).
- Для БД-инварианта рекомендуется оставить и прикладную проверку (чтобы вернуть понятный ответ `overlap`), и триггер (как страховку). Если выбирать один механизм для спецификации — основной атомарный механизм: **`BEGIN IMMEDIATE` + SELECT + INSERT**; триггер — дополнительный декларативный барьер.

### 4.4. Проверка поведения при одновременных запросах (Bun 1.4.5, SQLite 3.54.0, macOS)

Локальный эксперимент с двумя отдельными процессами Bun над одним файлом WAL-БД и таблицей `bookings(start_at, end_at)`:

| Сценарий | Поведение |
|---|---|
| Процесс A: `BEGIN IMMEDIATE`, держит блокировку ~800 мс, затем `INSERT`/`COMMIT`. Процесс B: `BEGIN IMMEDIATE` с `busy_timeout = 0` | B сразу получает `SQLITE_BUSY` (`errno 5`). |
| То же, но у B `busy_timeout = 5000` | B ждёт освобождения блокировки и успешно выполняет `INSERT`/`COMMIT` после A. |
| Процесс A: `BEGIN IMMEDIATE`, коммит через ~800 мс. Процесс B: `BEGIN DEFERRED`, делает `SELECT` (снимок), ждёт ~1.5 с, затем пытается `INSERT` | B получает `SQLITE_BUSY_SNAPSHOT` (`errno 517`), а не дубль. |

Это согласуется с документацией SQLite: `BUSY` при конфликте с другим соединением, `BUSY_SNAPSHOT` при попытке повысить устаревшую read-транзакцию в write ([SQLite: SQLITE_BUSY](https://sqlite.org/rescode.html#busy), [SQLite: SQLITE_BUSY_SNAPSHOT](https://sqlite.org/rescode.html#busy_snapshot)).

## 5. Альтернатива: PostgreSQL

### 5.1. Exclusion constraint

В PostgreSQL ограничение `EXCLUDE` гарантирует, что если любые две строки сравниваются по указанным колонкам/выражениям указанными операторами, не все сравнения вернут `TRUE` ([PostgreSQL: Exclusion Constraints](https://www.postgresql.org/docs/current/ddl-constraints.html#DDL-CONSTRAINTS-EXCLUSION)). Для непересечения полуоткрытых интервалов используется диапазонный тип `tstzrange` и оператор пересечения `&&`:

```sql
CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE booking (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_type_id bigint NOT NULL,
  during tstzrange NOT NULL,
  guest_name text NOT NULL,
  guest_email text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT booking_no_overlap
    EXCLUDE USING gist (event_type_id WITH =, during WITH &&)
);
```

- Диапазоны `tstzrange` поддерживают пересечение `&&`; пример с `room` + `during` и `EXCLUDE USING GIST (room WITH =, during WITH &&)` прямо приведён в документации, при этом для равенства по скалярной колонке (`room`/`event_type_id`) требуется `btree_gist` ([PostgreSQL: Constraints on Ranges](https://www.postgresql.org/docs/current/rangetypes.html#RANGETYPES-CONSTRAINT), [PostgreSQL: btree_gist](https://www.postgresql.org/docs/current/btree-gist.html)).
- Конструктор `tstzrange(start_at, end_at)` по умолчанию создаёт полуоткрытый интервал `[)`; можно указать явно `tstzrange(lower, upper, '[)')` ([PostgreSQL: Range Types — Constructing Ranges](https://www.postgresql.org/docs/current/rangetypes.html#RANGETYPES-CONSTRUCT)).
- `EXCLUDE` автоматически создаёт индекс, реализующий ограничение, и при нарушении возвращает ошибку `conflicting key value violates exclusion constraint` ([PostgreSQL: CREATE TABLE — EXCLUDE](https://www.postgresql.org/docs/current/sql-createtable.html#SQL-CREATETABLE-EXCLUDE), [PostgreSQL: Range Constraints example](https://www.postgresql.org/docs/current/rangetypes.html#RANGETYPES-CONSTRAINT)).
- В PostgreSQL 18+ (и в актуальной документации PostgreSQL 19) есть также синтаксис `UNIQUE (event_type_id, during WITHOUT OVERLAPS)`, который семантически эквивалентен `EXCLUDE USING GIST (event_type_id WITH =, during WITH &&)` и использует GiST-индекс; для скалярной колонки равенства по-прежнему нужен `btree_gist` ([PostgreSQL: CREATE TABLE — UNIQUE](https://www.postgresql.org/docs/current/sql-createtable.html#SQL-CREATETABLE-PARMS-UNIQUE)).

### 5.2. Serializable-транзакции без exclusion constraint

Можно было бы делать `SELECT` проверки + `INSERT` в транзакции уровня `SERIALIZABLE`: PostgreSQL гарантирует, что успешно закоммиченные параллельные serializable-транзакции эквивалентны некоторому последовательному выполнению, но при конфликтах одна из транзакций падает с ошибкой сериализации (`SQLSTATE 40001`), и приложение обязано делать retry всей транзакции ([PostgreSQL: Serializable Isolation Level](https://www.postgresql.org/docs/current/transaction-iso.html#XACT-SERIALIZABLE)). Документация также предупреждает, что даже при предварительной проверке ключа в serializable-транзакциях возможны нарушения unique-ограничений, если не все транзакции следуют протоколу проверки ([PostgreSQL: Serializable Isolation Level](https://www.postgresql.org/docs/current/transaction-iso.html#XACT-SERIALIZABLE)). Это рабочий, но более сложный в обработке ошибок вариант, чем декларативный `EXCLUDE`; для задачи «не пересекать интервалы» exclusion constraint проще и надёжнее.

### 5.3. Сравнение для MVP

| Критерий | SQLite (`bun:sqlite`) | PostgreSQL |
|---|---|---|
| Дополнительный сервис/процесс | Нет, встроен в Bun ([Bun: SQLite](https://bun.com/docs/runtime/sqlite)) | Нужен сервер PostgreSQL и драйвер/пул соединений |
| Декларативная защита от пересечений | Нет `EXCLUDE`; `CHECK` без подзапросов; вариант — `BEGIN IMMEDIATE` + SELECT + INSERT и/или триггер ([SQLite: CREATE TABLE](https://sqlite.org/lang_createtable.html), [SQLite: CREATE TRIGGER](https://sqlite.org/lang_createtrigger.html)) | `EXCLUDE USING gist` / `UNIQUE ... WITHOUT OVERLAPS` ([PostgreSQL: CREATE TABLE](https://www.postgresql.org/docs/current/sql-createtable.html#SQL-CREATETABLE-EXCLUDE)) |
| Конкурентная запись | Один писатель за раз, сериализация записей ([SQLite: WAL](https://sqlite.org/wal.html#concurrency)) | MVCC, несколько параллельных писателей; при serializable — retry ([PostgreSQL: Transaction Isolation](https://www.postgresql.org/docs/current/transaction-iso.html)) |
| Несколько Host / экземпляров | Нет: WAL не работает на сетевой ФС, все процессы на одной машине ([SQLite: WAL](https://sqlite.org/wal.html)) | Да, клиент-серверная архитектура |
| Эксплуатация | Файл на локальной ФС, бэкап должен учитывать `-wal`/`-shm` ([SQLite: WAL File](https://sqlite.org/wal.html#the_wal_file)) | Провижининг, обновления, бэкапы, мониторинг, секреты |
| Соответствие текущему стеку | Полное: Bun + Elysia, без новых зависимостей | Требует добавить зависимость и сервис, которых сейчас нет |

## 6. Практические оговорки для спецификации

### 6.1. Путь к файлу БД

- Файл БД должен находиться на **локальной файловой системе** Host, в каталоге, доступном для записи процессу Bun; рядом будут создаваться `-wal` и `-shm` ([SQLite: WAL — The WAL File](https://sqlite.org/wal.html#the_wal_file)).
- Нельзя размещать файл на сетевой ФС (NFS и т.п.) — SQLite не рекомендует это из-за ненадёжности блокировок/POSIX locks ([SQLite: Locking — How To Corrupt](https://sqlite.org/lockingv3.html#how_to_corrupt), [SQLite: WAL — Disadvantages](https://sqlite.org/wal.html)).
- Путь стоит сделать конфигурируемым (например, `DATABASE_PATH`), с дефолтом внутри `backend/` (например, `backend/data/app.sqlite`), а сам файл БД и sidecar-файлы добавить в `.gitignore`; при старте создавать каталог.
- Бэкап: копировать только `.sqlite` при активном WAL недостаточно — WAL является частью состояния БД; при отделении WAL можно потерять закоммиченные транзакции или повредить файл ([SQLite: WAL — The WAL File](https://sqlite.org/wal.html#the_wal_file)). Безопасный вариант — останавливать запись и делать checkpoint/закрывать соединение либо использовать штатный backup-механизм SQLite (`sqlite3_backup` / `VACUUM INTO`), не копируя файл «на горячую» вручную. На macOS Bun использует системный SQLite с persistent WAL: после `close()` файлы `-wal`/`-shm` могут оставаться; Bun документирует способ отключить persistent WAL (`SQLITE_FCNTL_PERSIST_WAL = 0`) и сделать `PRAGMA wal_checkpoint(TRUNCATE)` перед закрытием ([Bun: SQLite — WAL sidecar file cleanup](https://bun.com/docs/runtime/sqlite)).

### 6.2. Инициализация соединения

Рекомендуемая последовательность при открытии БД:

```ts
const db = new Database(databasePath);
db.run("PRAGMA busy_timeout = 5000;");   // до WAL/транзакций; иначе на старте можно получить SQLITE_BUSY
db.run("PRAGMA journal_mode = WAL;");
db.run("PRAGMA foreign_keys = ON;");     // по умолчанию в SQLite выключены
// опционально: db.run("PRAGMA synchronous = NORMAL;");
```

- `PRAGMA foreign_keys` по умолчанию выключен; включать явно при использовании `REFERENCES` ([SQLite: PRAGMA foreign_keys](https://sqlite.org/pragma.html#pragma_foreign_keys)).
- `journal_mode=WAL` возвращает фактический режим; если WAL не поддерживается VFS/ФС, режим может остаться прежним — стоит проверять результат pragma ([SQLite: WAL — Activating WAL](https://sqlite.org/wal.html#activating_and_configuring_wal_mode)). В локальном эксперименте установка `journal_mode=WAL` без `busy_timeout` при одновременном старте двух процессов приводила к `SQLITE_BUSY`, поэтому `busy_timeout` лучше выставлять первым.

### 6.3. Соединения и тесты

- Держать **одно общее соединение `Database` на процесс** (например, модульный singleton), не открывать новое соединение на каждый HTTP-запрос. Синхронный API блокирует поток событий на время запроса/транзакции — для MVP это приемлемо, но транзакции должны быть короткими ([Bun: SQLite](https://bun.com/docs/runtime/sqlite)).
- В тестах `:memory:` удобен для одного соединения, но каждый `:memory:` — отдельная БД; два соединения с `":memory:"` не видят данные друг друга ([SQLite: In-Memory Databases](https://sqlite.org/inmemorydb.html)). Если тестируем конкурентный доступ с несколькими соединениями/процессами — использовать временный файл во временном каталоге; shared-cache in-memory (`file::memory:?cache=shared`) работает только в пределах одного процесса ([SQLite: In-Memory Databases — Shared Cache](https://sqlite.org/inmemorydb.html)).
- В тестах можно выполнять миграции и создавать схему на временной БД, а в продакшене — применять идемпотентные миграции при старте (например, в транзакции; для отслеживания версии схемы можно использовать `PRAGMA user_version` ([SQLite: PRAGMA user_version](https://sqlite.org/pragma.html#pragma_user_version))).

### 6.4. Обработка ошибок и HTTP-статусы

Спецификации стоит зафиксировать маппинг ошибок:

- Пересечение найдено прикладной проверкой (или триггером `BOOKING_OVERLAP`) → конфликт, например `409 Conflict` (или `422`, если так принято в API-контракте); для триггера ловить `errno === 1811` / `SQLITE_CONSTRAINT_TRIGGER` ([SQLite: Result Codes](https://sqlite.org/rescode.html#constraint_trigger)).
- `SQLITE_BUSY` (`errno 5`) / `SQLITE_BUSY_SNAPSHOT` (`errno 517`) после исчерпания `busy_timeout` → не 409, а ошибка доступности/повторите позже (`503 Service Unavailable` или retry с ограничением); `busy_timeout` должен быть достаточным для типичной длительности короткой транзакции ([SQLite: SQLITE_BUSY](https://sqlite.org/rescode.html#busy), [SQLite: SQLITE_BUSY_SNAPSHOT](https://sqlite.org/rescode.html#busy_snapshot)).
- Ошибки `CHECK` (например, `start_at < end_at`), `NOT NULL`, `FOREIGN KEY` → `400/422` по правилам валидации API, а не 500.
- Наружу не отдавать сырые сообщения SQLite; логировать внутренние детали.

### 6.5. Ограничения принятого решения

- **Один Host и локальная ФС.** WAL не работает через сетевую ФС; все процессы должны быть на одной машине ([SQLite: WAL — Disadvantages](https://sqlite.org/wal.html)).
- **Один писатель.** Все записи сериализуются; при росте нагрузки на запись (много одновременных созданий/отмен броней) SQLite станет узким местом — тогда пора рассматривать PostgreSQL ([SQLite: WAL — Concurrency](https://sqlite.org/wal.html#concurrency)).
- **Синхронный API блокирует event loop** Bun на время выполнения запроса; не делать долгих транзакций и тяжёлых выборок внутри одного синхронного блока ([Bun: SQLite](https://bun.com/docs/runtime/sqlite)).
- **Версия SQLite.** Для WAL с несколькими соединениями желательно убедиться в наличии исправления WAL-reset bug (SQLite >= 3.51.3); на macOS используется системная сборка SQLite, на Linux/Windows — сборка Bun, поэтому версию стоит проверять через `select sqlite_version()` в конкретном окружении ([SQLite: WAL — The WAL-Reset Bug](https://sqlite.org/wal.html), [Bun: SQLite — macOS note](https://bun.com/docs/runtime/sqlite)).

## 7. Итоговая рекомендация

**Зафиксировать в спецификации:**

- Хранилище: **SQLite через встроенный `bun:sqlite`**, файл на локальной ФС одного Host (путь конфигурируемый, не в git, бэкап с учётом WAL).
- Схема: таблица `booking` с `event_type_id`, `start_at`, `end_at`, данными гостя, `created_at`; ограничение `CHECK (start_at < end_at)`; индекс по `(event_type_id, start_at, end_at)` для проверки пересечений.
- Атомарность: **`db.transaction(...).immediate()`** с синхронной проверкой пересечения и `INSERT`; на уровне БД — `BEFORE INSERT` триггер с `RAISE(ABORT, 'BOOKING_OVERLAP')` как страховка инварианта. `busy_timeout` (например, 5000 мс), `journal_mode=WAL`, `foreign_keys=ON`; `synchronous=NORMAL` — если допустима потеря последних коммитов при аварии питания.
- Гарантия: отсутствие пересечений при конкурентных HTTP-запросах в одном процессе (синхронная транзакция не прерывается event loop) и при нескольких процессах/соединениях на одной машине (`BEGIN IMMEDIATE` + `busy_timeout` + сериализация писателей SQLite).
- PostgreSQL — не для MVP; использовать при необходимости нескольких Host/экземпляров или высокой конкурентной записи, с ограничением `EXCLUDE USING gist (...)` (или `UNIQUE ... WITHOUT OVERLAPS` в PG 18+), чтобы защита была декларативной на уровне БД.

## Источники

- Bun: SQLite — https://bun.com/docs/runtime/sqlite
- Bun: Workers — https://bun.com/docs/runtime/workers
- SQLite: Transactions — https://sqlite.org/lang_transaction.html
- SQLite: Write-Ahead Logging — https://sqlite.org/wal.html
- SQLite: Isolation In SQLite — https://sqlite.org/isolation.html
- SQLite: PRAGMA busy_timeout — https://sqlite.org/pragma.html#pragma_busy_timeout
- SQLite: sqlite3_busy_timeout — https://sqlite.org/c3ref/busy_timeout.html
- SQLite: Result and Error Codes — https://sqlite.org/rescode.html
- SQLite: ON CONFLICT — https://sqlite.org/lang_conflict.html
- SQLite: CREATE TABLE — https://sqlite.org/lang_createtable.html
- SQLite: CREATE TRIGGER — https://sqlite.org/lang_createtrigger.html
- SQLite: Savepoints — https://sqlite.org/lang_savepoint.html
- SQLite: File Locking and Concurrency — https://sqlite.org/lockingv3.html
- SQLite: In-Memory Databases — https://sqlite.org/inmemorydb.html
- PostgreSQL: Constraints (Exclusion Constraints) — https://www.postgresql.org/docs/current/ddl-constraints.html#DDL-CONSTRAINTS-EXCLUSION
- PostgreSQL: CREATE TABLE (EXCLUDE / WITHOUT OVERLAPS) — https://www.postgresql.org/docs/current/sql-createtable.html
- PostgreSQL: Range Types — https://www.postgresql.org/docs/current/rangetypes.html
- PostgreSQL: btree_gist — https://www.postgresql.org/docs/current/btree-gist.html
- PostgreSQL: Transaction Isolation — https://www.postgresql.org/docs/current/transaction-iso.html
- MDN: JavaScript Event loop (run-to-completion) — https://developer.mozilla.org/en-US/docs/Web/JavaScript/Event_loop#run-to-completion
