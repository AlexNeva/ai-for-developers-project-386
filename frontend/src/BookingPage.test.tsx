import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  jsonResponse,
  mockFetch,
  type RecordedRequest,
} from "./test/fetchMock.ts";
import { renderTestApp } from "./test/renderApp.tsx";

const EVENT_TYPE = {
  id: "2f0f1c3a-1111-4111-8111-111111111111",
  title: "Звонок 30 минут",
  description: "Обсудим проект",
  durationMinutes: 30,
};

const TIMEZONE = "Europe/Moscow";
const HOST_TODAY = "2026-12-16";
const HOST_LAST_DAY = "2026-12-29";

const slotsByDate: Record<string, Array<{ startAt: string; endAt: string }>> = {
  "2026-12-16": [
    {
      startAt: "2026-12-16T10:00:00.000Z",
      endAt: "2026-12-16T10:30:00.000Z",
    },
    {
      startAt: "2026-12-16T14:30:00.000Z",
      endAt: "2026-12-16T15:00:00.000Z",
    },
  ],
  "2026-12-17": [
    {
      startAt: "2026-12-17T06:00:00.000Z",
      endAt: "2026-12-17T06:30:00.000Z",
    },
    {
      startAt: "2026-12-17T06:30:00.000Z",
      endAt: "2026-12-17T07:00:00.000Z",
    },
    {
      startAt: "2026-12-17T14:30:00.000Z",
      endAt: "2026-12-17T15:00:00.000Z",
    },
  ],
};

interface ApiMockOptions {
  eventType?: typeof EVENT_TYPE | (() => Response | Promise<Response>);
  hostConfig?: { timezone: string } | (() => Response | Promise<Response>);
  slots?: (
    request: RecordedRequest,
    date: { from: string | null; to: string | null },
  ) => Response | Promise<Response>;
}

function mockBookingApi(options: ApiMockOptions = {}) {
  return mockFetch((request) => {
    if (
      request.method === "GET" &&
      request.path === `/api/event-types/${EVENT_TYPE.id}`
    ) {
      if (typeof options.eventType === "function") {
        return options.eventType();
      }
      return jsonResponse(options.eventType ?? EVENT_TYPE);
    }

    if (request.method === "GET" && request.path === "/api/host-config") {
      if (typeof options.hostConfig === "function") {
        return options.hostConfig();
      }
      return jsonResponse(options.hostConfig ?? { timezone: TIMEZONE });
    }

    if (
      request.method === "GET" &&
      request.path === `/api/event-types/${EVENT_TYPE.id}/slots`
    ) {
      const params = new URLSearchParams(request.search);
      const from = params.get("from");
      const to = params.get("to");
      if (options.slots) {
        return options.slots(request, { from, to });
      }
      return jsonResponse({
        timezone: TIMEZONE,
        slots: from ? (slotsByDate[from] ?? []) : [],
      });
    }

    return jsonResponse(
      { error: { code: "NOT_FOUND", message: "not found" } },
      404,
    );
  });
}

const renderBooking = () => renderTestApp(`/book/${EVENT_TYPE.id}`).router;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-16T09:55:00.000Z"));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

describe("/book/$eventTypeId", () => {
  it("shows loading and then the event summary, host timezone label and 14-day date selector on direct load", async () => {
    let resolveEventType: ((response: Response) => void) | undefined;
    const { requests } = mockBookingApi({
      eventType: () =>
        new Promise<Response>((resolve) => {
          resolveEventType = resolve;
        }),
    });
    await renderBooking();

    expect(await screen.findByText("Загрузка...")).toBeInTheDocument();

    resolveEventType?.(jsonResponse(EVENT_TYPE));

    expect(
      await screen.findByRole("heading", { name: "Звонок 30 минут" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Обсудим проект")).toBeInTheDocument();
    expect(screen.getByText("Длительность: 30 минут")).toBeInTheDocument();
    expect(
      await screen.findByText(
        "Время указано в часовом поясе Хоста: Europe/Moscow (UTC+3)",
      ),
    ).toBeInTheDocument();

    const datesGroup = screen.getByRole("group", { name: "Дата" });
    const dateButtons = Array.from(
      datesGroup.querySelectorAll<HTMLButtonElement>("button"),
    );
    expect(dateButtons).toHaveLength(14);
    expect(
      screen.getByRole("button", { name: "16 декабря 2026" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.getByRole("button", { name: "29 декабря 2026" }),
    ).toHaveAttribute("aria-pressed", "false");
    expect(
      screen.queryByRole("button", { name: "30 декабря 2026" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "15 декабря 2026" }),
    ).not.toBeInTheDocument();

    expect(
      await screen.findByRole("button", { name: "13:00" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "16 декабря 2026" }),
    ).toBeInTheDocument();

    const slotsRequest = requests.find((request) =>
      request.path.endsWith("/slots"),
    );
    expect(slotsRequest?.search).toBe(`?from=${HOST_TODAY}&to=${HOST_TODAY}`);
    expect(slotsRequest?.search).not.toContain(HOST_LAST_DAY);
  });

  it("displays available slots in host timezone and loads slots for another date", async () => {
    const { requests } = mockBookingApi();
    const user = userEvent.setup();
    await renderBooking();

    expect(
      await screen.findByRole("button", { name: "13:00" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "17:30" })).toBeInTheDocument();

    const tomorrowButton = screen.getByRole("button", {
      name: "17 декабря 2026",
    });
    await user.click(tomorrowButton);

    expect(
      await screen.findByRole("heading", { name: "17 декабря 2026" }),
    ).toBeInTheDocument();
    expect(tomorrowButton).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.getByRole("button", { name: "16 декабря 2026" }),
    ).toHaveAttribute("aria-pressed", "false");

    expect(screen.getByRole("button", { name: "09:00" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "09:30" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "17:30" })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "13:00" }),
    ).not.toBeInTheDocument();

    const slotRequests = requests.filter((request) =>
      request.path.endsWith("/slots"),
    );
    expect(
      slotRequests.some(
        (request) => request.search === "?from=2026-12-17&to=2026-12-17",
      ),
    ).toBe(true);
  });

  it("lets the guest select a slot", async () => {
    mockBookingApi();
    const user = userEvent.setup();
    await renderBooking();

    const slot = await screen.findByRole("button", { name: "13:00" });
    expect(slot).toHaveAttribute("aria-pressed", "false");
    await user.click(slot);
    expect(slot).toHaveAttribute("aria-pressed", "true");

    await user.click(screen.getByRole("button", { name: "17:30" }));
    expect(screen.getByRole("button", { name: "17:30" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: "13:00" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("shows the empty state when a day has no slots", async () => {
    mockBookingApi({
      slots: () => jsonResponse({ timezone: TIMEZONE, slots: [] }),
    });

    await renderBooking();

    expect(
      await screen.findByText(
        "На этот день свободных слотов нет. Выберите другую дату.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "16 декабря 2026" }),
    ).toBeInTheDocument();
  });

  it("shows an error with retry when the event type fails to load", async () => {
    let attempts = 0;
    const { requests } = mockBookingApi({
      eventType: () => {
        attempts += 1;
        if (attempts === 1) {
          return jsonResponse(
            { error: { code: "INTERNAL_ERROR", message: "boom" } },
            500,
          );
        }
        return jsonResponse(EVENT_TYPE);
      },
    });
    const user = userEvent.setup();
    await renderBooking();

    expect(
      await screen.findByText(
        "Не удалось загрузить данные. Попробуйте ещё раз.",
      ),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Повторить" }));

    expect(
      await screen.findByRole("heading", { name: "Звонок 30 минут" }),
    ).toBeInTheDocument();
    expect(
      requests.filter(
        (request) => request.path === `/api/event-types/${EVENT_TYPE.id}`,
      ),
    ).toHaveLength(2);
  });

  it("shows an error with retry when host config fails to load", async () => {
    let attempts = 0;
    mockBookingApi({
      hostConfig: () => {
        attempts += 1;
        if (attempts === 1) {
          return jsonResponse(
            { error: { code: "INTERNAL_ERROR", message: "boom" } },
            500,
          );
        }
        return jsonResponse({ timezone: TIMEZONE });
      },
    });
    const user = userEvent.setup();
    await renderBooking();

    expect(
      await screen.findByText(
        "Не удалось загрузить данные. Попробуйте ещё раз.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Звонок 30 минут" }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Повторить" }));

    expect(
      await screen.findByText(
        "Время указано в часовом поясе Хоста: Europe/Moscow (UTC+3)",
      ),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole("button", { name: "13:00" }),
    ).toBeInTheDocument();
    expect(attempts).toBe(2);
  });

  it("shows an error with retry when slots fail to load", async () => {
    let attempts = 0;
    mockBookingApi({
      slots: () => {
        attempts += 1;
        if (attempts === 1) {
          return jsonResponse(
            { error: { code: "INTERNAL_ERROR", message: "boom" } },
            500,
          );
        }
        return jsonResponse({
          timezone: TIMEZONE,
          slots: slotsByDate[HOST_TODAY] ?? [],
        });
      },
    });
    const user = userEvent.setup();
    await renderBooking();

    expect(
      await screen.findByRole("heading", { name: "Звонок 30 минут" }),
    ).toBeInTheDocument();
    expect(
      await screen.findByText(
        "Не удалось загрузить данные. Попробуйте ещё раз.",
      ),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Повторить" }));

    expect(
      await screen.findByRole("button", { name: "13:00" }),
    ).toBeInTheDocument();
    expect(attempts).toBe(2);
  });

  it("computes the 14-day window from host-local today across year boundaries", async () => {
    vi.setSystemTime(new Date("2026-12-31T22:30:00.000Z"));
    mockBookingApi({
      hostConfig: { timezone: TIMEZONE },
      slots: () => jsonResponse({ timezone: TIMEZONE, slots: [] }),
    });

    await renderBooking();

    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "1 января 2027" }),
      ).toHaveAttribute("aria-pressed", "true");
    });
    expect(
      screen.getByRole("button", { name: "14 января 2027" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "15 января 2027" }),
    ).not.toBeInTheDocument();
  });
});
