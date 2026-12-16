# callMe

Сервис бронирования встреч: Хост создаёт типы событий и видит предстоящие бронирования, Гость выбирает свободный слот и оставляет контакты. Backend — Elysia на Bun с SQLite, frontend — React, Vite и TanStack Query/Router.

## Публичная ссылка

Приложение опубликовано на Railway (резервная площадка, так как Render MCP без API-ключа недоступен):

**https://callme-production-c2d6b00c.up.railway.app**

Один контейнер обслуживает и frontend, и API на порту из переменной `PORT` (в текущем деплое `PORT=8080`). Хост входит на `/host` по секрету `HOST_SECRET`.

## Docker

Образ собирается из корневого `Dockerfile`: frontend собирается в `node:26-bookworm-slim`, затем `frontend/dist` и backend попадают в образ на `oven/bun:1.4.5-slim`. В production Elysia раздаёт статику frontend и API на одном порту.

```bash
docker build -t callme .
docker run --rm -p 8080:8080 \
  -e PORT=8080 \
  -e HOST_SECRET=replace-with-a-secret-of-at-least-32-chars \
  -e DATABASE_PATH=/data/callme.sqlite \
  -v callme-data:/data \
  callme
```

Приложение слушает `0.0.0.0:$PORT`; если `PORT` не задан, используется `3000`. Если `HOST_SECRET` не задан при запуске контейнера, entrypoint генерирует случайный секрет на время жизни контейнера и пишет предупреждение в лог (в секрете можно войти на `/host` только до перезапуска). Для постоянного деплоя задавайте `HOST_SECRET` явно. Переменные backend:

- `HOST_SECRET` — секрет Хоста, не короче 32 символов; без него backend не запустится, а Docker-образ сгенерирует временный секрет;
- `PORT` — порт HTTP-сервера (по умолчанию `3000`);
- `HOST_TIMEZONE` — IANA-часовой пояс (по умолчанию `UTC`);
- `HOST_WORKING_HOURS` — JSON с рабочими интервалами по дням недели;
- `DATABASE_PATH` — путь к SQLite-файлу (по умолчанию `data/callme.sqlite`, в образе — `/data/callme.sqlite`).

## Деплой

### Render

В репозитории есть `render.yaml`: web-сервис собирается из `Dockerfile`, Render сам передаёт приложению `PORT`, а `HOST_SECRET` генерируется платформой. Для запуска создайте Blueprint из репозитория или сервис типа Web Service с Docker runtime и задайте переменные `HOST_SECRET`, `DATABASE_PATH=/data/callme.sqlite` (при необходимости — `HOST_TIMEZONE`, `HOST_WORKING_HOURS`).

### Railway (используется для публичной ссылки выше)

`railway.json` задаёт сборку из `Dockerfile` и healthcheck `/openapi/json`. Сервис `callme` подключён к ветке `feat/docker-deploy` репозитория `AlexNeva/ai-for-developers-project-386`. В переменных сервиса заданы:

- `HOST_SECRET` — сгенерированный секрет (не хранится в репозитории);
- `PORT=8080` — приложение слушает этот порт, публичный домен Railway направлен на порт `8080`;
- `HOST_TIMEZONE=UTC`;
- `DATABASE_PATH=/data/callme.sqlite`.

При деплое из другой ветки или после слияния в `main` подключите сервис к нужной ветке и направьте домен на фактический `PORT`.

## MCP-сервер хостинга

В проектном `opencode.json` подключены два MCP-сервера хостинга. Секреты в конфигурации не хранятся.

### Render MCP

Render MCP доступен по адресу `https://mcp.render.com/mcp`. В `opencode.json` он настроен с заголовком `Authorization: Bearer {env:RENDER_API_KEY}` — OpenCode подставляет значение из окружения.

Порядок подключения:

1. Создайте API-ключ в Render Dashboard: Account Settings → API Keys (достаточно прав для нужного workspace).
2. Экспортируйте его в окружение, где запущен OpenCode, не записывая в файлы репозитория:
   ```bash
   export RENDER_API_KEY="<ваш Render API key>"
   ```
3. Перезапустите/переоткройте OpenCode при необходимости и проверьте подключение:
   ```bash
   opencode mcp list
   ```
   Сервер `render` должен быть подключён. Если ключ не задан, запросы Render MCP возвращают `unauthorized` — это ожидаемо.

### Railway MCP

Railway MCP подключён через OAuth по адресу `https://mcp.railway.com` — без API-ключа в конфигурации:

```bash
opencode mcp auth railway
opencode mcp list
```

Команда `opencode mcp auth railway` открывает браузер для входа в Railway; токены OAuth хранятся вне репозитория. Также авторизация доступна через `/mcps` в интерфейсе OpenCode.

## Ограничения хранения данных

Данные (типы событий и бронирования) хранятся в локальном SQLite-файле по пути `DATABASE_PATH` — в контейнере это `/data/callme.sqlite`.

- Файловая система контейнера **непостоянна**: без подключённого тома/диска данные теряются при передеплое, перезапуске или замене инстанса. В частности, на бесплатном Render без persistent disk и на Railway без volume история бронирований не сохраняется между деплоями; в текущем деплое Railway том не подключён, поэтому после передеплоя данные сбрасываются.
- Для сохранения данных подключите volume/disk и смонтируйте его в `/data` (Render — платный persistent disk, Railway — volume с `mountPath: /data`), либо переведите хранилище на внешнюю БД.
- SQLite рассчитан на один инстанс приложения: горизонтальное масштабирование и несколько реплик не имеют общей БД и могут конфликтовать.
- Резервное копирование, ретеншн персональных данных Гостей и миграция на управляемую БД в рамках MVP не настроены.

## Разработка

Проект использует `mise` (см. `mise.toml`):

```bash
mise trust && mise install
mise run check       # OpenAPI freshness, линтеры, типы, тесты и smoke backend
mise run api:gen     # перегенерировать OpenAPI-клиент после изменения API
mise daemons start   # backend :3000 и frontend :5173 для локальной разработки
```
