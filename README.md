# Календарь звонков


[![hexlet-check](https://github.com/AlexNeva/ai-for-developers-project-386/actions/workflows/hexlet-check.yml/badge.svg)](https://github.com/AlexNeva/ai-for-developers-project-386/actions)

Разработайте совместно с ИИ сервис для бронирования календаря

Учебный проект Хекслета: https://ru.hexlet.io/programs/ai-for-developers
Как это должно работать: https://files.hexlet.app/a/2ipc5m

## Стек

- Frontend: React 19 + TypeScript + Vite 8 (Tailwind CSS v4, shadcn/ui)
- Backend: Elysia на Bun
- Линтер и форматтер: Biome 2.6.11 (конфиги — `backend/biome.json`, `frontend/biome.json`)
- Тесты: Vitest + Testing Library (frontend), `bun test` (backend)
- Dev-окружение: [mise](https://mise.jdx.dev) — версии инструментов, переменные
  окружения, задачи, хуки и фоновые сервисы (daemons на pitchfork) описаны
  в корневом `mise.toml`, точные версии зафиксированы в `mise.lock`
- Git-хуки: [hk](https://hk.jdx.dev) (`hk.pkl` в корне и в подпроектах)

## Установка

Всё окружение разработки ставится через mise — отдельно ставить Node, Bun,
pnpm, Biome, hk и pitchfork не нужно.

```bash
git clone https://github.com/AlexNeva/ai-for-developers-project-386.git
cd ai-for-developers-project-386

# 1. Поставить сам mise (один раз на машину) и активировать его в shell:
curl https://mise.run | sh
echo 'eval "$(/Users/$USER/.local/bin/mise activate zsh)"' >> ~/.zshrc  # для zsh; путь — где лежит ваш mise

# 2. Доверить конфиг проекта и поставить инструменты зафиксированных версий:
mise trust
mise install
```

Шаг `mise install` через `postinstall`-хук из `mise.toml` сам ставит
зависимости backend (bun) и frontend (pnpm) из lockfile и устанавливает
git-хуки hk. При входе в проект в активированном shell хук `enter`
подтягивает зависимости, если их нет.

## Использование

Фоновые серверы разработки описаны как daemons mise (pitchfork):

```bash
mise daemons start            # backend (:3000) и frontend (:5173)
mise daemons ls               # список и состояние
mise daemons logs frontend    # логи сервиса
mise daemons stop             # остановить все сервисы проекта
```

Или запуск в foreground, по отдельности:

```bash
mise run dev:backend          # Elysia (bun --watch), http://localhost:3000
mise run dev:frontend         # Vite, http://localhost:5173
mise run build                # сборка фронтенда (tsc -b && vite build)
```

Проверки — одной командой локально, в git-хуках и в GitHub Actions
(workflow `check`):

```bash
mise run check   # Biome (lint+format) + TypeScript в обоих пакетах + дымовой тест
mise run lint
mise run typecheck
mise run test
mise run format  # применить фиксы Biome (write-режим)
```

Дымовой тест поднимает backend-daemon и проверяет `GET /` по HTTP, плюс
гоняет оба тестовых набора. После `mise run check` backend останется
запущен — остановить: `mise daemons stop backend`.

Git-хуки (hk, ставятся автоматически при `mise install`; вручную —
`hk install --mise`):

- `pre-commit` — Biome-fix только по застейдженным файлам;
- `pre-push` — полный `mise run check`.

---

<details>
<summary>Автоматические тесты Хекслета</summary>

Тесты запускаются на каждый коммит. За запуск отвечает файл `.github/workflows/hexlet-check.yml` — не удаляйте и не переименовывайте ни его, ни репозиторий.

</details>

## О Хекслете

[Хекслет](https://ru.hexlet.io/) — школа программирования: авторские программы обучения с практикой, поддержкой наставников и реальными проектами, которые остаются в резюме. Этот репозиторий — один из таких проектов.
