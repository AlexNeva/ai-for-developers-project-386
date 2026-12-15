# Хранилище и атомарная защита от пересечений Бронирований (Bun/Elysia)

**Тикет:** wayfinder #4 — «Хранилище и атомарная защита от пересечений Бронирований в стеке Bun/Elysia».

**Вопрос:** какие варианты хранилища и атомарной защиты от пересечения Бронирований доступны в текущем стеке Bun 1.4.5 + Elysia и какие у них ограничения; какие механизмы реально гарантируют «проверить пересечение и вставить Бронирование» атомарно, в одном и нескольких процессах.

**Инвариант:** два Бронирования не пересекаются по времени у единственного предконфигурированного Хоста, в том числе между разными Event Types и при конкурентных запросах.

## Краткий вывод

1. **В текущем стеке (Bun + Elysia, без внешних сервисов) работоспособный вариант — SQLite через `bun:sqlite`** (файл на локальном диске), с `PRAGMA journal_mode = WAL`, `PRAGMA busy_timeout = N` на каждом соединении и атомарным блоком **`BEGIN IMMEDIATE` (в Bun: `db.transaction(fn).immediate()`) → `SELECT` пересечений → `INSERT` → `COMMIT`**. Внутри одного процесса JS-поток один, а `bun:sqlite` синхронный, поэтому атомарный блок не перемежается с другими запросами. Между процессами/воркерами запись сериализует SQLite: второй писатель ждёт `busy_timeout`, затем видит уже закоммиченную строку и отклоняет пересечение.
2. **`BEGIN DEFERRED` (обычный `db.transaction(fn)` по умолчанию) для «прочитать → записать» опасен**: при конкурентной записи транзакция может упасть с `SQLITE_BUSY_SNAPSHOT`, причём `busy_timeout` этот случай не ждёт (см. эксперимент). Это не приводит к пересечению, но требует повторять **всю** транзакцию целиком; без повтора запрос падает ошибкой.
3. **В SQLite нет декларативного ограничения «непересекаемость диапазонов»**: `UNIQUE` проверяет только равенство, `CHECK` не может содержать подзапросы. Поэтому инвариант обеспечивается дисциплиной транзакции (`BEGIN IMMEDIATE`) и/или **триггером `BEFORE INSERT/UPDATE` с `RAISE(ABORT, ...)`**, который проверяет пересечение в том же write-statement (проверено экспериментально; работает и как страховка от забытого `BEGIN IMMEDIATE`, но остаётся частью схемы приложения).
4. **SQLite не подходит для нескольких машин/контейнеров с разными файловыми системами**: WAL требует общей памяти и не работает по сети; писать в один файл безопасно только процессы на одном хосте. Для нескольких инстансов приложения или декларативной гарантии на уровне БД — **PostgreSQL** с exclusion constraint: `EXCLUDE USING gist (host_id WITH =, tstzrange(start_at, end_at, '[)') WITH &&)` (нужно расширение `btree_gist`). Это единственный рассмотренный вариант, где самопересечение запрещено схемой БД, а не кодом приложения.
5. **Рекомендация:** если развёртывание — один инстанс Bun-сервиса с локальным персистентным диском, брать **SQLite (`bun:sqlite`) + WAL + `busy_timeout` + `BEGIN IMMEDIATE` + retry на `SQLITE_BUSY`/`SQLITE_BUSY_SNAPSHOT`** (триггер — по желанию как defense-in-depth). Если нужны несколько инстансов/хостов или инвариант должен быть гарантирован схемой БД — **PostgreSQL + exclusion constraint**. Выбор фиксирует спецификация; ниже — факты и оговорки для грилинга.

---

## 1. SQLite / `bun:sqlite` в Bun 1.4.5

### 1.1. Факты API и транзакций

- `bun:sqlite` — встроенный **синхронный** драйвер: `new Database(path)`, `db.query()/prepare()/run()`, `db.transaction(fn)` ([Bun docs: SQLite](https://bun.com/docs/runtime/sqlite)).
- `db.transaction(fn)` возвращает обёртку с вариантами `deferred` / `immediate` / `exclusive`: `fn(args)`, `fn.deferred(args)` (`BEGIN DEFERRED`), `fn.immediate(args)` (`BEGIN IMMEDIATE`), `fn.exclusive(args)` (`BEGIN EXCLUSIVE`). При исключении драйвер откатывает транзакцию; вложенные вызовы становятся `SAVEPOINT`.
- **Критическая оговорка Bun:** обёртка транзакции должна быть **синхронной**. Если внутри `async`-функции есть `await`, драйвер коммитит при первом возврате промиса, и код после `await` выполняется уже вне транзакции; ошибка там ничего не откатит. В Elysia-хендлере все `await` (парсинг тела, проверки, auth) должны быть **до** входа в синхронную транзакцию.
- `PRAGMA busy_timeout = N` задаёт busy-handler соединения (альтернатива `sqlite3_busy_timeout()`); максимум 2147483647 мс; таймаут действует **на соединение**, поэтому PRAGMA нужно выполнять на каждом открытом `Database`. Значение ≤ 0 отключает busy handler ([SQLite PRAGMA busy_timeout](https://www.sqlite.org/pragma.html#pragma_busy_timeout), [sqlite3_busy_timeout](https://www.sqlite.org/c3ref/busy_timeout.html)).
- `PRAGMA journal_mode = WAL` включает WAL; режим **персистентен в файле БД** и применяется ко всем соединениям этого файла. WAL даёт «много читателей + один писатель»; читатели не блокируют писателя и наоборот ([SQLite WAL](https://www.sqlite.org/wal.html), [Bun docs: WAL mode](https://bun.com/docs/runtime/sqlite#wal-mode)).
- `PRAGMA synchronous = NORMAL` ускоряет коммиты в WAL (синк на checkpoint, а не на каждом коммите): при потере питания можно потерять последние коммиты, но не повредить БД (SQLite WAL, Bun docs). По умолчанию `FULL`; выбор durability — предмет спецификации.
- На macOS Bun использует системный SQLite (Apple), на Linux/Windows — статически слинкованный SQLite из поставки Bun; версию можно проверить `select sqlite_version()`. В проверке на этой машине: Bun 1.4.5, SQLite **3.54.0** ([Bun docs: SQLite, примечание про macOS](https://bun.com/docs/runtime/sqlite)).
- **WAL-reset bug** в SQLite 3.7.0–3.51.2 (исправлен в 3.51.3) проявляется в WAL при двух и более соединениях в разных потоках/процессах, пишущих/чекпоинтящих одновременно; в документации рекомендуется версия ≥ 3.51.3 ([SQLite WAL §11](https://www.sqlite.org/wal.html)). Для деплоя стоит явно проверять версию SQLite на целевой платформе.

### 1.2. Почему важен `BEGIN IMMEDIATE`

SQLite поддерживает несколько одновременных read-транзакций, но **только одну write-транзакцию** ([SQLite Transactions §2.1](https://www.sqlite.org/lang_transaction.html)).

- `BEGIN DEFERRED` (по умолчанию) не берёт блокировку записи до первого write-запроса. Если первой была `SELECT`, транзакция держит read-снимок; попытка затем писать, когда другой процесс уже изменил БД, даёт `SQLITE_BUSY` / `SQLITE_BUSY_SNAPSHOT` ([SQLite Transactions §2.2](https://www.sqlite.org/lang_transaction.html), [SQLite result codes: SQLITE_BUSY_SNAPSHOT](https://www.sqlite.org/rescode.html#busy_snapshot)).
- `BEGIN IMMEDIATE` сразу начинает write-транзакцию. Он может сам вернуть `SQLITE_BUSY` при занятом писателе, но **после успешного `BEGIN IMMEDIATE` SQLite гарантирует, что последующие операции вплоть до `COMMIT` не вернут `SQLITE_BUSY`** ([SQLite result codes: SQLITE_BUSY](https://www.sqlite.org/rescode.html#busy)). Это ровно то, что нужно для «проверить пересечение → вставить».
- **Busy handler вызывается не всегда**: если SQLite видит риск взаимоблокировки (например, одно соединение держит read-lock и хочет стать писателем, а второе уже писатель), он возвращает `SQLITE_BUSY` сразу, не запуская busy handler ([sqlite3_busy_handler](https://www.sqlite.org/c3ref/busy_handler.html)). В WAL именно так проявляется `SQLITE_BUSY_SNAPSHOT` — `busy_timeout` его не ждёт.

### 1.3. Эксперимент: два процесса Bun на одном файле SQLite

Условия: Bun 1.4.5, SQLite 3.54.0 (macOS), два независимых процесса `bun`, один файл БД, `PRAGMA journal_mode=WAL`, `PRAGMA busy_timeout=<N>`, таблица `bookings(id, start_at, end_at)`. Процесс A в транзакции читает пересечения, держит транзакцию ~500 мс (имитация работы), затем вставляет `[10,20)`. Процесс B стартует после того, как A начала транзакцию и прочитала пересечения, читает пересечения и пытается вставить `[11,21)`.

| Сценарий | Поведение A | Поведение B | Итог |
|---|---|---|---|
| `BEGIN DEFERRED`, `busy_timeout=5000` | читает 0, через 500 мс вставка падает **`SQLITE_BUSY_SNAPSHOT`** примерно через 500 мс (не ждёт 5000 мс) | читает 0, вставляет, коммитит | B победил, A упал; пересечения нет, но A должна повторить **всю** транзакцию |
| `BEGIN IMMEDIATE`, `busy_timeout=5000` | берёт write-lock, читает 0, вставляет, коммитит | `BEGIN IMMEDIATE` ждёт ~500 мс; после коммита A читает пересечение = 1 и корректно отклоняет бронирование | чистое детерминированное отклонение |
| `BEGIN IMMEDIATE`, `busy_timeout=100` | то же | `BEGIN IMMEDIATE` падает **`SQLITE_BUSY`** примерно через 100 мс | нужен retry/backoff или увеличенный `busy_timeout` |

Вывод эксперимента: **оба процесса-писателя всё равно сериализуются SQLite**, и пересечение не возникает; но `DEFERRED` даёт неожиданный `SQLITE_BUSY_SNAPSHOT` (не покрыт `busy_timeout`) и требует повтора всей транзакции, а `IMMEDIATE` даёт предсказуемую очередь и чистое «занято» после проверки.

### 1.4. Можно ли объявить запрет пересечений в схеме SQLite?

- **`UNIQUE` не подходит для произвольных интервалов**: ограничение проверяет равенство комбинации колонок; `UNIQUE(host_id, start_at)` запрещает только одинаковое начало, но не частичное пересечение `[10,20)` и `[15,25)` ([SQLite CREATE TABLE §3.6](https://www.sqlite.org/lang_createtable.html)).
- **`CHECK` не может ссылаться на другие строки**: выражение `CHECK` не может содержать подзапрос ([SQLite CREATE TABLE §3.7](https://www.sqlite.org/lang_createtable.html)).
- **Exclusion constraints / range-типов в SQLite нет** (в списке ограничений CREATE TABLE только PRIMARY KEY, UNIQUE, CHECK, FOREIGN KEY).
- **Дискретная сетка слотов**: если продукт готов зафиксировать минимальную гранулярность (например, 15/30 минут) и все границы бронирований кратны ей, можно материализовать занятые юниты в таблице `booking_slots(host_id, slot_index)` с `PRIMARY KEY(host_id, slot_index)` — тогда пересечение ловит обычный `UNIQUE/PK`. Это ограничение модели данных (шаг сетки, объём строк, переносы/отмены, DST), а не бесплатный трюк; для произвольных диапазонов не годится.

### 1.5. Триггер как DB-level страховка в SQLite

SQLite-триггер `BEFORE INSERT` (и `BEFORE UPDATE`, если бронирования можно менять) может атомарно проверить пересечение в том же операторе и прервать его через `RAISE(ABORT, 'booking_overlap')`:

```sql
CREATE TRIGGER no_overlap_insert
BEFORE INSERT ON bookings
FOR EACH ROW
WHEN EXISTS (
  SELECT 1 FROM bookings
  WHERE start_at < NEW.end_at AND end_at > NEW.start_at
)
BEGIN
  SELECT RAISE(ABORT, 'booking_overlap');
END;
```

Для мягкой отмены (`status = 'cancelled'`) в `WHEN`/подзапрос добавляется фильтр активных статусов; для переноса нужен аналогичный `BEFORE UPDATE ... WHEN NEW.id <> OLD.id` (или проверка с исключением `OLD.id`).

Проверено на Bun 1.4.5 / SQLite 3.54.0, два процесса одновременно делают `INSERT` без явной транзакции, `busy_timeout=5000` и `0`:

- один `INSERT` успешен, второй получает `SQLITE_CONSTRAINT_TRIGGER: booking_overlap`;
- в БД остаётся ровно одно Бронирование;
- касание границ `[15,25)` и `[25,35)` разрешено (полуоткрытые интервалы);
- пересечение с другим `event_type` отклоняется (триггер не фильтрует по типу события — соответствует инварианту «между разными Event Types»);
- при `busy_timeout=0` проигравший также может получить `SQLITE_BUSY`, если попал в момент блокировки, — retry на `SQLITE_BUSY` всё равно нужен.

Ограничения подхода: триггер — часть схемы приложения (нужен в миграциях, легко забыть при переписывании таблицы/добавлении статусов), он не заменяет транзакцию для составных операций (например, создание Бронирования + запись аудита/связанных строк), и всё так же опирается на файловую блокировку SQLite (только один хост). Синтаксис и семантика `RAISE` — [SQLite CREATE TRIGGER](https://www.sqlite.org/lang_createtrigger.html).

### 1.6. Один процесс vs несколько процессов vs несколько машин

- **Внутри одного процесса Bun** JS выполняется в одном потоке; синхронный вызов `bun:sqlite` блокирует event loop, поэтому другая Elysia-корутина не может вклиниться между `SELECT` и `INSERT` внутри синхронной транзакции. Минус — транзакция блокирует обработку всех запросов на время своей работы, поэтому она должна быть короткой (без ожиданий/сетевых вызовов).
- **Воркеры Bun** — отдельные потоки со своим JS-контекстом ([Bun docs: Workers](https://bun.com/docs/runtime/workers)); каждый открытый `Database` — отдельное соединение SQLite, и между ними действуют те же правила блокировок/`SQLITE_BUSY`, что и между процессами.
- **Несколько процессов Bun на одном хосте с одним файлом** — безопасно: SQLite использует файловые блокировки ОС и WAL shared-memory (`-wal`, `-shm`), запись сериализуется; нужны `busy_timeout` и retry.
- **Несколько машин/контейнеров**: WAL требует, чтобы все процессы были на одном хосте и имели общую память; по сети WAL не работает, POSIX-блокировки на NFS/сетевых ФС ненадёжны ([SQLite WAL §1](https://www.sqlite.org/wal.html), [SQLite File Locking §6](https://www.sqlite.org/lockingv3.html)). Если приложение масштабируется горизонтально или диск контейнера не персистентен/не общий — SQLite не даёт инварианта, нужна СУБД (PostgreSQL) или строго один экземпляр с локальным persistent volume.
- **WAL sidecar-файлы**: `-wal` и `-shm` — часть состояния БД; при копировании/бэкапе нельзя отделять их от основного файла (или нужно корректно закрывать соединения/делать checkpoint). На macOS Bun использует Apple SQLite с persistent WAL, и sidecar-файлы могут оставаться после `close()` ([Bun docs: WAL sidecar file cleanup](https://bun.com/docs/runtime/sqlite#wal-sidecar-file-cleanup), [SQLite WAL §4](https://www.sqlite.org/wal.html)).

### 1.7. Отдельная оговорка: `Bun.SQL` (SQLite-адаптер) для веб-сервера

У Bun есть универсальный `Bun.SQL` с SQLite-адаптером ([Bun docs: SQL](https://bun.com/docs/runtime/sql#sqlite)), но для критической секции бронирования он требует осторожности:

- SQLite-адаптер использует **одно соединение** на процесс; `sql.begin` отправляет обычный `BEGIN` (то есть `DEFERRED`), а «обычный `sql`-запрос не ждёт транзакцию и выполняется на том же соединении, внутри открытой транзакции» ([Bun docs: SQL → Transactions](https://bun.com/docs/runtime/sql#transactions)). В Elysia-сервере параллельные запросы могут попасть внутрь чужой транзакции или ждать `sql.begin` без явного контроля.
- Поэтому для атомарного блока в SQLite в рамках этого стека проще и безопаснее **`bun:sqlite` с синхронным `db.transaction(...).immediate()`** (или триггер + короткий `INSERT`), а не асинхронный `Bun.SQL` SQLite. Если нужен PostgreSQL — `Bun.SQL` поддерживает его нативно (пул соединений, `sql.begin`, транзакции) без npm-драйвера.

---

## 2. PostgreSQL как альтернатива

### 2.1. Exclusion constraint (декларативная защита)

PostgreSQL поддерживает exclusion constraints: две строки не могут быть одновременно «равны» по одним колонкам и пересекаться по другим операторам ([PostgreSQL: Constraints §5.5.6](https://www.postgresql.org/docs/current/ddl-constraints.html#DDL-CONSTRAINTS-EXCLUSION), [CREATE TABLE: EXCLUDE](https://www.postgresql.org/docs/current/sql-createtable.html#SQL-CREATETABLE-EXCLUDE)). Для хоста с диапазоном времени:

```sql
CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE bookings (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  host_id     bigint NOT NULL,
  event_type  text   NOT NULL,
  start_at    timestamptz NOT NULL,
  end_at      timestamptz NOT NULL,
  period      tstzrange GENERATED ALWAYS AS (tstzrange(start_at, end_at, '[)')) STORED,
  CHECK (end_at > start_at),
  EXCLUDE USING gist (host_id WITH =, period WITH &&)
);
```

- `btree_gist` даёт GiST operator class для `=` на `bigint`/`uuid`/`text` и т.п. (по умолчанию GiST не умеет обычное равенство B-tree типов); для `tstzrange`/`tsrange` есть встроенные range-операторы, `&&` — пересечение ([btree_gist](https://www.postgresql.org/docs/current/btree-gist.html), [Range Types](https://www.postgresql.org/docs/current/rangetypes.html)).
- Exclusion constraint проверяется ядром БД при вставке/обновлении под конкурентной нагрузкой: два одновременных `INSERT` с пересекающимися диапазонами не могут оба закоммититься; второй получает ошибку нарушения exclusion constraint (SQLSTATE `23P01`, `exclusion_violation`) после ожидания/сериализации по индексу. Приложению остаётся обработать ошибку как конфликт (например, 409) — проверять пересечение отдельным `SELECT` не требуется.
- Полуоткрытый диапазон `'[)'` означает `[start_at, end_at)`: касающиеся бронирования (`end_at == start_at`) не пересекаются. `CHECK (end_at > start_at)` нужен отдельно: пустой/перевёрнутый диапазон не должен приниматься молча.
- `host_id WITH =` ограничивает правило одним Хостом; `event_type` намеренно не входит в constraint, чтобы пересечения запрещались между разными Event Types. Если Event Type не важен для инварианта — не добавлять его в индекс.
- В PostgreSQL 18+ есть также стандартизированный синтаксис `UNIQUE (host_id, period WITHOUT OVERLAPS)` для range-колонки, который реализуется через exclusion constraint ([CREATE TABLE: UNIQUE](https://www.postgresql.org/docs/current/sql-createtable.html#SQL-CREATETABLE-UNIQUE)); на более старых версиях используется `EXCLUDE USING gist`.
- Exclusion constraints могут быть `DEFERRABLE`/`INITIALLY DEFERRED` (проверка на коммите) — это опция для сценариев с перестановкой/обменом, но для public booking достаточно `NOT DEFERRABLE` (проверка сразу после оператора), чтобы раньше вернуть конфликт.

### 2.2. Альтернативы внутри PostgreSQL

- **Advisory locks**: `SELECT pg_advisory_xact_lock(host_id)` в начале транзакции сериализует бронирования одного Хоста, затем `SELECT` пересечений + `INSERT`. Работает, но это снова дисциплина приложения (нужно не забыть лок во всех путях изменения и держать транзакцию короткой); функции `pg_advisory_xact_lock`/`pg_advisory_lock` и их семантика — [PostgreSQL: Advisory Lock Functions](https://www.postgresql.org/docs/current/functions-admin.html#FUNCTIONS-ADVISORY-LOCKS).
- **`SERIALIZABLE`**: транзакции с проверкой пересечения могут падать с serialization failure (`40001`) и требуют retry; exclusion constraint проще и точнее выражает инвариант.
- **`SELECT ... FOR UPDATE` по строке Хоста**: тоже сериализует, но требует строки-«замка» и той же дисциплины.

### 2.3. Ограничения PostgreSQL для этого проекта

- Нужен отдельный сервис/процесс PostgreSQL (сейчас в стеке его нет; есть только Bun + Elysia + фронтенд). Это DevOps- и эксплуатационная нагрузка: запуск, миграции, бэкапы, соединения, секреты.
- Bun умеет работать с PostgreSQL нативно через `Bun.SQL` (`postgres://...`, пул соединений, `sql.begin`) ([Bun docs: SQL](https://bun.com/docs/runtime/sql)); можно также использовать npm-драйвер, но встроенный вариант не требует новых зависимостей.
- Время хранить как `timestamptz` (или нормализованный UTC), не как локальные строки; интервалы — полуоткрытые `[start, end)`, иначе касание границ будет считаться пересечением.
- Для локальной разработки/тестов потребуется поднять PostgreSQL (или использовать контейнер/сервис в mise/daemon); это влияет на `mise run check` и тестовую инфраструктуру.

---

## 3. Сравнение вариантов

| Вариант | Атомарность в 1 процессе | Между процессами на 1 хосте | Между машинами | Декларативная гарантия в БД | Инфраструктура | Главные оговорки |
|---|---|---|---|---|---|---|
| SQLite `bun:sqlite` + `BEGIN IMMEDIATE` + `busy_timeout` | Да (синхронная транзакция, один поток) | Да (файловые блокировки + WAL; retry на `SQLITE_BUSY`) | Нет (WAL не по сети) | Нет (только дисциплина кода) | Файл на локальном диске | `DEFERRED` → `SQLITE_BUSY_SNAPSHOT`; синхронный блок блокирует event loop; sidecar WAL; версия SQLite ≥ 3.51.3 |
| SQLite + `BEGIN IMMEDIATE` + trigger `RAISE(ABORT)` | Да | Да | Нет | Частично (триггер в схеме, но не constraint) | Файл | Нужны триггеры на INSERT/UPDATE и фильтр статусов; обходить триггер можно только отключив его; всё ещё один хост |
| SQLite + дискретная сетка слотов + `UNIQUE(host_id, slot)` | Да | Да | Нет | Да, для фиксированной гранулярности | Файл | Меняет модель данных: шаг сетки, строки на каждый юнит, DST/переносы; не для произвольных интервалов |
| PostgreSQL + `EXCLUDE USING gist` (`btree_gist`) | Да | Да | Да | Да | Нужен сервер PostgreSQL | Ошибка `23P01` → конфликт; `CHECK end > start`; полуоткрытые range-границы; `CREATE EXTENSION btree_gist` |
| PostgreSQL + advisory lock / `SERIALIZABLE` | Да | Да | Да | Нет (логика в коде) | Нужен сервер PostgreSQL | Дисциплина блокировок/retry `40001`; сложнее в сопровождении, чем exclusion constraint |

---

## 4. Рекомендация для спецификации (с оговорками)

**Рекомендуемый механизм по умолчанию для текущего стека (один Bun-инстанс, локальный персистентный диск):**

1. Хранилище — **SQLite-файл** через `bun:sqlite` (путь к файлу — конфиг/переменная окружения; файл и его `-wal`/`-shm` на локальном persistent volume).
2. При инициализации каждого соединения:
   - `PRAGMA journal_mode = WAL;` (персистентно в файле, можно один раз при миграции/старте);
   - `PRAGMA busy_timeout = 5000;` (значение зафиксировать в спецификации; настроить под нагрузку);
   - при необходимости `PRAGMA synchronous = NORMAL;` (осознанный выбор durability).
3. Создание Бронирования — **одна короткая синхронная транзакция `BEGIN IMMEDIATE`** (`db.transaction(fn).immediate()` или явные `BEGIN IMMEDIATE`/`COMMIT`):
   ```ts
   const createBooking = db.transaction((input) => {
     const overlap = db.query(
       "SELECT 1 FROM bookings WHERE start_at < ? AND end_at > ? LIMIT 1"
     ).get(input.endAt, input.startAt);
     if (overlap) return { ok: false as const, reason: "overlap" as const };
     const res = db.query(
       "INSERT INTO bookings (host_id, event_type, guest_name, start_at, end_at) VALUES (?, ?, ?, ?, ?)"
     ).run(input.hostId, input.eventType, input.guestName, input.startAt, input.endAt);
     return { ok: true as const, id: res.lastInsertRowid };
   }).immediate;
   ```
   - Все `await` (чтение тела, валидация, проверка секрета Хоста) — **до** вызова `createBooking`; внутри не должно быть `await`.
   - `start_at`/`end_at` — нормализованные UTC-значения (например, integer epoch ms или ISO-строка единого формата); интервал полуоткрытый `[start_at, end_at)`, проверка `end_at > start_at` до вставки; пересечение — `existing.start_at < new.end_at AND existing.end_at > new.start_at`.
   - `host_id` в запросе обязателен (единственный Хост, но модель не должна ломаться, если появится колонка); `event_type` в условие пересечения **не входит**.
4. **Retry-политика:** при `SQLITE_BUSY` (и на всякий случай `SQLITE_BUSY_SNAPSHOT` / `SQLITE_PROTOCOL`) повторять **всю** операцию `createBooking` с небольшим backoff и ограничением попыток; при исчерпании — 503/409 по контракту. `SQLITE_BUSY` возможен даже на `BEGIN IMMEDIATE` при исчерпании `busy_timeout`.
5. **Триггер `no_overlap_insert` (и `no_overlap_update`, если бронирования редактируются/отменяются)** — рекомендованная страховка в схеме (defense-in-depth), особенно если появятся другие пути записи. Спецификация должна явно зафиксировать, что триггер обязателен и как обрабатываются отмены (фильтр активных статусов) и переносы.
6. **Тесты:** минимум один тест конкурентности с двумя независимыми соединениями/процессами (или отдельными `Database`-соединениями + принудительной задержкой между `SELECT` и `INSERT`), проверяющий, что при одновременных запросах на один слот создаётся ровно одно Бронирование, а второе получает отказ; плюс тесты касания границ, разных Event Types и отмены.

**Когда выбирать PostgreSQL вместо SQLite:**

- если планируется больше одного экземпляра приложения/контейнера или несколько хостов;
- если нужен персистентный диск, который не гарантируется средой развёртывания (serverless/эфемерные контейнеры);
- если команда хочет, чтобы инвариант «непересечение» гарантировался схемой БД, а не только кодом приложения и/или триггером.

Тогда спецификация фиксирует **PostgreSQL + `btree_gist` + exclusion constraint** (SQL выше), обработку ошибки `23P01` как бизнес-конфликта (409) и `CHECK (end_at > start_at)`; операции создания связанных записей выполняются в одной транзакции.

**Что спецификация должна решить явно (вопросы для грилинга):**

- Топология развёртывания: гарантированно один инстанс с локальным диском или возможны реплики/несколько хостов? (Это главный развилка SQLite vs PostgreSQL.)
- Нужна ли декларативная гарантия в БД (exclusion constraint) или достаточно транзакции приложения (+ триггер)?
- Модель отмены/переноса Бронирования: мягкая отмена статусом или удаление? Нужны ли триггеры на `UPDATE`/фильтр статусов?
- Формат и granularity времени: UTC epoch ms vs `timestamptz`; полуоткрытые интервалы; можно ли бронировать встык?
- Durability (`synchronous = NORMAL` vs `FULL`) и допустимая задержка/таймаут конфликта; код ответа при пересечении и при временной недоступности БД (`SQLITE_BUSY`).
- Нужен ли аудит/история попыток/отмен (отдельные таблицы) и участвует ли он в той же транзакции.

---

## 5. Источники

- Bun SQLite: https://bun.com/docs/runtime/sqlite
  - WAL mode, `synchronous = NORMAL`, sidecar-файлы: https://bun.com/docs/runtime/sqlite#wal-mode и https://bun.com/docs/runtime/sqlite#wal-sidecar-file-cleanup
  - Transactions (`db.transaction`, `immediate`, синхронность обёртки): https://bun.com/docs/runtime/sqlite#transactions
- Bun SQL (SQLite/PostgreSQL, `sql.begin`, транзакции SQLite): https://bun.com/docs/runtime/sql и https://bun.com/docs/runtime/sql#transactions
- Bun Workers: https://bun.com/docs/runtime/workers
- SQLite Transactions (DEFERRED/IMMEDIATE/EXCLUSIVE, один писатель): https://www.sqlite.org/lang_transaction.html
- SQLite WAL (конкурентность, локальность, WAL-reset bug): https://www.sqlite.org/wal.html
- SQLite PRAGMA busy_timeout: https://www.sqlite.org/pragma.html#pragma_busy_timeout
- SQLite sqlite3_busy_timeout: https://www.sqlite.org/c3ref/busy_timeout.html
- SQLite sqlite3_busy_handler (busy handler не вызывается при риске deadlock): https://www.sqlite.org/c3ref/busy_handler.html
- SQLite Result Codes (SQLITE_BUSY, SQLITE_BUSY_SNAPSHOT, SQLITE_PROTOCOL): https://www.sqlite.org/rescode.html
- SQLite CREATE TABLE (UNIQUE, CHECK без подзапросов, список ограничений): https://www.sqlite.org/lang_createtable.html
- SQLite CREATE TRIGGER / RAISE: https://www.sqlite.org/lang_createtrigger.html
- SQLite File Locking (блокировки, сетевые ФС): https://www.sqlite.org/lockingv3.html
- PostgreSQL Constraints, Exclusion Constraints: https://www.postgresql.org/docs/current/ddl-constraints.html#DDL-CONSTRAINTS-EXCLUSION
- PostgreSQL CREATE TABLE, EXCLUDE / UNIQUE WITHOUT OVERLAPS: https://www.postgresql.org/docs/current/sql-createtable.html
- PostgreSQL btree_gist: https://www.postgresql.org/docs/current/btree-gist.html
- PostgreSQL Range Types: https://www.postgresql.org/docs/current/rangetypes.html
- PostgreSQL Advisory Lock Functions: https://www.postgresql.org/docs/current/functions-admin.html#FUNCTIONS-ADVISORY-LOCKS

### Локальная проверка

Эксперименты выполнены 2026-12-16 в worktree `research/storage-atomic-booking` на Bun 1.4.5 (`mise exec -- bun`), SQLite 3.54.0 (macOS). Скрипты были временными (вне репозитория) и не коммитились; результаты описаны в §1.3 и §1.5.
