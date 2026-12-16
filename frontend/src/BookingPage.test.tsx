import { cleanup, screen, waitFor, within } from "@testing-library/react";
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
  booking?: (
    request: RecordedRequest,
    body: Record<string, unknown>,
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

    if (request.method === "POST" && request.path === "/api/bookings") {
      const parsedBody = request.body
        ? (JSON.parse(request.body) as Record<string, unknown>)
        : {};
      if (options.booking) {
        return options.booking(request, parsedBody);
      }
      return jsonResponse(
        { error: { code: "NOT_FOUND", message: "not found" } },
        404,
      );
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
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  sessionStorage.clear();
  localStorage.clear();
});

async function chooseSlotAndFillForm(
  user: ReturnType<typeof userEvent.setup>,
  options: {
    slotName?: string;
    name?: string;
    email?: string;
    note?: string;
  } = {},
) {
  await user.click(
    await screen.findByRole("button", { name: options.slotName ?? "13:00" }),
  );
  await user.type(screen.getByLabelText("Имя"), options.name ?? "Иван Петров");
  await user.type(
    screen.getByLabelText("Email"),
    options.email ?? "ivan@example.com",
  );
  const note = options.note ?? "Обсудим проект";
  if (note) {
    await user.type(screen.getByLabelText("Заметка"), note);
  }
}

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

  it("books a selected slot and shows confirmation details in host timezone", async () => {
    const booking = {
      id: "9c1a1111-2222-4333-8444-555555555555",
      eventTypeId: EVENT_TYPE.id,
      startAt: "2026-12-16T10:00:00.000Z",
      endAt: "2026-12-16T10:30:00.000Z",
      guestName: "Иван Петров",
      guestEmail: "ivan@example.com",
      guestNote: "Обсудим проект",
      createdAt: "2026-12-16T09:55:00.000Z",
    };
    const { requests } = mockBookingApi({
      booking: () => jsonResponse(booking, 201),
    });
    const user = userEvent.setup();
    await renderBooking();

    await screen.findByRole("button", { name: "13:00" });
    const submit = screen.getByRole("button", {
      name: "Подтвердить бронирование",
    });
    expect(submit).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "13:00" }));
    expect(submit).toBeEnabled();

    await user.type(screen.getByLabelText("Имя"), "Иван Петров");
    await user.type(screen.getByLabelText("Email"), "ivan@example.com");
    await user.type(screen.getByLabelText("Заметка"), "Обсудим проект");
    await user.click(submit);

    expect(
      await screen.findByRole("heading", { name: "Вы записаны!" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Звонок 30 минут")).toBeInTheDocument();
    expect(screen.getByText("16 декабря 2026")).toBeInTheDocument();
    expect(screen.getByText("13:00")).toBeInTheDocument();
    expect(screen.getByText("Иван Петров")).toBeInTheDocument();
    expect(screen.getByText("ivan@example.com")).toBeInTheDocument();
    expect(screen.getByText(booking.id)).toBeInTheDocument();
    expect(
      screen.getByText(
        "Время указано в часовом поясе Хоста: Europe/Moscow (UTC+3)",
      ),
    ).toBeInTheDocument();

    const bookingRequests = requests.filter(
      (request) =>
        request.method === "POST" && request.path === "/api/bookings",
    );
    expect(bookingRequests).toHaveLength(1);
    expect(JSON.parse(bookingRequests[0]?.body ?? "{}")).toEqual({
      eventTypeId: EVENT_TYPE.id,
      startAt: "2026-12-16T10:00:00.000Z",
      guestName: "Иван Петров",
      guestEmail: "ivan@example.com",
      guestNote: "Обсудим проект",
    });
  });

  it("shows field-level validation errors from the API without creating a booking", async () => {
    const { requests } = mockBookingApi({
      booking: () =>
        jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Проверьте корректность полей запроса.",
              details: [
                {
                  field: "guestName",
                  message: "Имя должно содержать от 1 до 120 символов.",
                },
                {
                  field: "guestEmail",
                  message: "Укажите корректный email длиной до 254 символов.",
                },
              ],
            },
          },
          422,
        ),
    });
    const user = userEvent.setup();
    await renderBooking();
    await chooseSlotAndFillForm(user, { name: " ", email: "bad-email" });

    await user.click(
      screen.getByRole("button", { name: "Подтвердить бронирование" }),
    );

    expect(
      await screen.findByText("Имя должно содержать от 1 до 120 символов."),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Укажите корректный email длиной до 254 символов."),
    ).toBeInTheDocument();
    expect(screen.queryByText("Вы записаны!")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Имя")).toHaveValue(" ");
    expect(screen.getByLabelText("Email")).toHaveValue("bad-email");
    expect(screen.getByRole("button", { name: "13:00" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(
      requests.filter(
        (request) =>
          request.method === "POST" && request.path === "/api/bookings",
      ),
    ).toHaveLength(1);
  });

  it("handles 409 SLOT_CONFLICT by refetching slots, resetting the slot and keeping the form", async () => {
    let slotsRequests = 0;
    let conflict = false;
    const occupiedStartAt = "2026-12-16T10:00:00.000Z";
    const { requests } = mockBookingApi({
      slots: (_request, { from }) => {
        slotsRequests += 1;
        const date = from ?? HOST_TODAY;
        const all = slotsByDate[date] ?? [];
        return jsonResponse({
          timezone: TIMEZONE,
          slots: conflict
            ? all.filter((slot) => slot.startAt !== occupiedStartAt)
            : all,
        });
      },
      booking: () => {
        conflict = true;
        return jsonResponse(
          {
            error: {
              code: "SLOT_CONFLICT",
              message: "Это время уже занято. Выберите другой слот.",
            },
          },
          409,
        );
      },
    });
    const user = userEvent.setup();
    await renderBooking();
    await chooseSlotAndFillForm(user);
    expect(slotsRequests).toBe(1);

    await user.click(
      screen.getByRole("button", { name: "Подтвердить бронирование" }),
    );

    expect(
      await screen.findByText("Это время уже занято. Выберите другой слот."),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(
        screen.queryByRole("button", { name: "13:00" }),
      ).not.toBeInTheDocument();
    });
    expect(slotsRequests).toBeGreaterThanOrEqual(2);
    expect(screen.getByRole("button", { name: "17:30" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(
      screen.getByRole("button", { name: "Подтвердить бронирование" }),
    ).toBeDisabled();
    expect(screen.getByLabelText("Имя")).toHaveValue("Иван Петров");
    expect(screen.getByLabelText("Email")).toHaveValue("ivan@example.com");
    expect(screen.getByLabelText("Заметка")).toHaveValue("Обсудим проект");
    expect(screen.queryByText("Вы записаны!")).not.toBeInTheDocument();
    expect(
      requests.filter(
        (request) =>
          request.method === "POST" && request.path === "/api/bookings",
      ),
    ).toHaveLength(1);
  });

  it("shows the 503 storage busy message without a confirmation", async () => {
    mockBookingApi({
      booking: () =>
        jsonResponse(
          {
            error: {
              code: "STORAGE_BUSY",
              message: "Сервис временно недоступен. Попробуйте ещё раз.",
            },
          },
          503,
        ),
    });
    const user = userEvent.setup();
    await renderBooking();
    await chooseSlotAndFillForm(user);

    await user.click(
      screen.getByRole("button", { name: "Подтвердить бронирование" }),
    );

    expect(
      await screen.findByText(
        "Сервис временно недоступен. Попробуйте ещё раз.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText("Вы записаны!")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Имя")).toHaveValue("Иван Петров");
  });

  it("shows a generic error for unexpected failures and allows a manual retry", async () => {
    let attempts = 0;
    const booking = {
      id: "9c1a1111-2222-4333-8444-555555555555",
      eventTypeId: EVENT_TYPE.id,
      startAt: "2026-12-16T10:00:00.000Z",
      endAt: "2026-12-16T10:30:00.000Z",
      guestName: "Иван Петров",
      guestEmail: "ivan@example.com",
      guestNote: null,
      createdAt: "2026-12-16T09:55:00.000Z",
    };
    const { requests } = mockBookingApi({
      booking: () => {
        attempts += 1;
        if (attempts === 1) {
          return jsonResponse(
            { error: { code: "INTERNAL_ERROR", message: "boom" } },
            500,
          );
        }
        return jsonResponse(booking, 201);
      },
    });
    const user = userEvent.setup();
    await renderBooking();
    await chooseSlotAndFillForm(user, { note: "" });

    await user.click(
      screen.getByRole("button", { name: "Подтвердить бронирование" }),
    );
    expect(
      await screen.findByText(
        "Не удалось загрузить данные. Попробуйте ещё раз.",
      ),
    ).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "Подтвердить бронирование" }),
    );
    expect(
      await screen.findByRole("heading", { name: "Вы записаны!" }),
    ).toBeInTheDocument();
    expect(
      requests.filter(
        (request) =>
          request.method === "POST" && request.path === "/api/bookings",
      ),
    ).toHaveLength(2);
  });

  it("keeps confirmation only in component state and does not repeat POST on remount", async () => {
    const booking = {
      id: "9c1a1111-2222-4333-8444-555555555555",
      eventTypeId: EVENT_TYPE.id,
      startAt: "2026-12-16T10:00:00.000Z",
      endAt: "2026-12-16T10:30:00.000Z",
      guestName: "Иван Петров",
      guestEmail: "ivan@example.com",
      guestNote: "Обсудим проект",
      createdAt: "2026-12-16T09:55:00.000Z",
    };
    const { requests } = mockBookingApi({
      booking: () => jsonResponse(booking, 201),
    });
    const user = userEvent.setup();
    await renderBooking();
    await chooseSlotAndFillForm(user);
    await user.click(
      screen.getByRole("button", { name: "Подтвердить бронирование" }),
    );
    expect(
      await screen.findByRole("heading", { name: "Вы записаны!" }),
    ).toBeInTheDocument();
    expect(sessionStorage.length).toBe(0);
    expect(localStorage.length).toBe(0);

    const postsAfterSuccess = requests.filter(
      (request) => request.method === "POST",
    ).length;
    expect(postsAfterSuccess).toBe(1);

    cleanup();
    const slotsBeforeRemount = requests.filter(
      (request) => request.method === "GET" && request.path.endsWith("/slots"),
    ).length;

    await renderBooking();

    expect(
      await screen.findByRole("button", { name: "13:00" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Вы записаны!" }),
    ).not.toBeInTheDocument();
    expect(screen.getByLabelText("Имя")).toHaveValue("");
    expect(screen.getByLabelText("Email")).toHaveValue("");
    expect(screen.getByLabelText("Заметка")).toHaveValue("");
    await waitFor(() => {
      expect(
        requests.filter(
          (request) =>
            request.method === "GET" && request.path.endsWith("/slots"),
        ).length,
      ).toBeGreaterThan(slotsBeforeRemount);
    });
    expect(
      requests.filter((request) => request.method === "POST"),
    ).toHaveLength(1);
  });

  it("refetches fresh slots on window focus and removes a slot occupied elsewhere", async () => {
    let occupied = false;
    const occupiedStartAt = "2026-12-16T10:00:00.000Z";
    const { requests } = mockBookingApi({
      slots: (_request, { from }) => {
        const date = from ?? HOST_TODAY;
        const all = slotsByDate[date] ?? [];
        return jsonResponse({
          timezone: TIMEZONE,
          slots: occupied
            ? all.filter((slot) => slot.startAt !== occupiedStartAt)
            : all,
        });
      },
    });
    await renderBooking();
    expect(
      await screen.findByRole("button", { name: "13:00" }),
    ).toBeInTheDocument();
    const slotRequests = () =>
      requests.filter(
        (request) =>
          request.method === "GET" && request.path.endsWith("/slots"),
      );
    expect(slotRequests()).toHaveLength(1);

    occupied = true;
    window.dispatchEvent(new Event("visibilitychange"));

    await waitFor(() => {
      expect(slotRequests().length).toBeGreaterThanOrEqual(2);
    });
    await waitFor(() => {
      expect(
        screen.queryByRole("button", { name: "13:00" }),
      ).not.toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: "17:30" })).toBeInTheDocument();
  });

  it("groups multi-day slots under visible host-timezone day headings", async () => {
    const multiDaySlots = [
      {
        startAt: "2026-12-16T10:00:00.000Z",
        endAt: "2026-12-16T10:30:00.000Z",
      },
      {
        startAt: "2026-12-17T06:00:00.000Z",
        endAt: "2026-12-17T06:30:00.000Z",
      },
      {
        startAt: "2026-12-17T06:30:00.000Z",
        endAt: "2026-12-17T07:00:00.000Z",
      },
    ];
    mockBookingApi({
      slots: () => jsonResponse({ timezone: TIMEZONE, slots: multiDaySlots }),
    });
    await renderBooking();

    const secondHeading = await screen.findByRole("heading", {
      name: "17 декабря 2026",
    });
    const firstHeading = screen.getByRole("heading", {
      name: "16 декабря 2026",
    });
    const firstGroup = firstHeading.closest("section");
    const secondGroup = secondHeading.closest("section");
    expect(firstGroup).not.toBeNull();
    expect(secondGroup).not.toBeNull();
    if (!firstGroup || !secondGroup) {
      return;
    }

    expect(
      within(firstGroup).getByRole("button", { name: "13:00" }),
    ).toBeInTheDocument();
    expect(
      within(firstGroup).queryByRole("button", { name: "09:00" }),
    ).not.toBeInTheDocument();
    expect(
      within(secondGroup).getByRole("button", { name: "09:00" }),
    ).toBeInTheDocument();
    expect(
      within(secondGroup).getByRole("button", { name: "09:30" }),
    ).toBeInTheDocument();
    expect(
      within(secondGroup).queryByRole("button", { name: "13:00" }),
    ).not.toBeInTheDocument();
  });

  it("renders the host UTC offset for the selected date across DST", async () => {
    vi.setSystemTime(new Date("2026-10-25T12:00:00.000Z"));
    mockBookingApi({
      hostConfig: { timezone: "America/New_York" },
      slots: () => jsonResponse({ timezone: "America/New_York", slots: [] }),
    });
    const user = userEvent.setup();
    await renderBooking();

    expect(
      await screen.findByText(
        "Время указано в часовом поясе Хоста: America/New_York (UTC-4)",
      ),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "2 ноября 2026" }));
    expect(
      await screen.findByText(
        "Время указано в часовом поясе Хоста: America/New_York (UTC-5)",
      ),
    ).toBeInTheDocument();
  });

  it("maps rate-limit errors on booking submit", async () => {
    mockBookingApi({
      booking: () =>
        jsonResponse(
          {
            error: {
              code: "TOO_MANY_ATTEMPTS",
              message: "Слишком много неудачных попыток. Попробуйте позже.",
            },
          },
          429,
        ),
    });
    const user = userEvent.setup();
    await renderBooking();
    await chooseSlotAndFillForm(user);

    await user.click(
      screen.getByRole("button", { name: "Подтвердить бронирование" }),
    );

    expect(
      await screen.findByText(
        "Слишком много неудачных попыток. Попробуйте позже.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText("Вы записаны!")).not.toBeInTheDocument();
  });

  it("maps storage-busy errors when slots fail to load", async () => {
    mockBookingApi({
      slots: () =>
        jsonResponse(
          {
            error: {
              code: "STORAGE_BUSY",
              message: "Сервис временно недоступен. Попробуйте ещё раз.",
            },
          },
          503,
        ),
    });
    await renderBooking();

    expect(
      await screen.findByText(
        "Сервис временно недоступен. Попробуйте ещё раз.",
      ),
    ).toBeInTheDocument();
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
