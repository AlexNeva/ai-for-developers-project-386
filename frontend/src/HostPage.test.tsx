import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HOST_SECRET_STORAGE_KEY } from "@/lib/hostSecret";
import {
  jsonResponse,
  mockFetch,
  type RecordedRequest,
} from "./test/fetchMock.ts";
import { renderTestApp } from "./test/renderApp.tsx";

const renderApp = (initialPath = "/host") => renderTestApp(initialPath).router;

const SECRET = "s".repeat(32);

const EVENT_TYPES = [
  {
    id: "2f0f1c3a-1111-4111-8111-111111111111",
    title: "Звонок 30 минут",
    description: "Обсудим проект",
    durationMinutes: 30,
  },
  {
    id: "3f0f1c3a-2222-4222-8222-222222222222",
    title: "Созвон 60 минут",
    description: "",
    durationMinutes: 60,
  },
];

const BOOKINGS = [
  {
    id: "booking-earlier",
    eventTypeId: EVENT_TYPES[0]?.id,
    startAt: "2026-12-16T10:00:00.000Z",
    endAt: "2026-12-16T10:30:00.000Z",
    guestName: "Иван Петров",
    guestEmail: "ivan@example.com",
    guestNote: null,
    createdAt: "2026-12-16T08:00:00.000Z",
  },
  {
    id: "booking-later",
    eventTypeId: EVENT_TYPES[1]?.id,
    startAt: "2026-12-17T11:00:00.000Z",
    endAt: "2026-12-17T12:00:00.000Z",
    guestName: "Анна Смирнова",
    guestEmail: "anna@example.com",
    guestNote: "Обсудим проект",
    createdAt: "2026-12-16T09:00:00.000Z",
  },
];

interface HostApiOptions {
  hostConfig?: (request: RecordedRequest) => Response | Promise<Response>;
  eventTypes?: (request: RecordedRequest) => Response | Promise<Response>;
  bookings?: (request: RecordedRequest) => Response | Promise<Response>;
  createEventType?: (request: RecordedRequest) => Response | Promise<Response>;
}

function mockHostApi(options: HostApiOptions = {}) {
  return mockFetch((request) => {
    if (request.method === "GET" && request.path === "/api/host-config") {
      return (
        options.hostConfig?.(request) ??
        jsonResponse({ timezone: "Europe/Moscow" })
      );
    }
    if (request.method === "GET" && request.path === "/api/event-types") {
      return (
        options.eventTypes?.(request) ?? jsonResponse({ items: EVENT_TYPES })
      );
    }
    if (request.method === "GET" && request.path === "/api/host/bookings") {
      return options.bookings?.(request) ?? jsonResponse({ items: BOOKINGS });
    }
    if (request.method === "POST" && request.path === "/api/event-types") {
      return (
        options.createEventType?.(request) ??
        jsonResponse(
          {
            id: "4f0f1c3a-3333-4333-8333-333333333333",
            title: "Звонок 30 минут",
            description: "Обсудим проект",
            durationMinutes: 30,
          },
          201,
        )
      );
    }
    return jsonResponse(
      { error: { code: "NOT_FOUND", message: "not found" } },
      404,
    );
  });
}

const unauthorizedResponse = () =>
  jsonResponse(
    {
      error: {
        code: "UNAUTHORIZED",
        message: "Требуется верный секрет Хоста.",
      },
    },
    401,
  );

const tooManyAttemptsResponse = () =>
  jsonResponse(
    {
      error: {
        code: "TOO_MANY_ATTEMPTS",
        message: "Слишком много неудачных попыток. Попробуйте позже.",
      },
    },
    429,
  );

async function fillEventTypeForm(
  user: ReturnType<typeof userEvent.setup>,
  options: {
    title: string;
    description?: string;
    durationMinutes?: string;
  },
) {
  const titleInput = await screen.findByLabelText("Название");
  await user.clear(titleInput);
  await user.type(titleInput, options.title);

  const descriptionInput = screen.getByLabelText("Описание");
  await user.clear(descriptionInput);
  if (options.description) {
    await user.type(descriptionInput, options.description);
  }

  if (options.durationMinutes !== undefined) {
    const durationInput = screen.getByLabelText("Длительность, минут");
    await user.clear(durationInput);
    await user.type(durationInput, options.durationMinutes);
  }
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

describe("/host", () => {
  it("asks for the host secret, stores it in sessionStorage and sends it only in Authorization", async () => {
    const { requests } = mockHostApi();
    const user = userEvent.setup();
    const router = await renderApp("/host");

    expect(
      await screen.findByRole("heading", { name: "Панель Хоста" }),
    ).toBeInTheDocument();
    expect(requests).toHaveLength(0);

    const secretInput = screen.getByLabelText("Хозяйский секрет");
    expect(secretInput).toHaveAttribute("type", "password");
    await user.type(secretInput, SECRET);
    await user.click(screen.getByRole("button", { name: "Войти" }));

    expect(sessionStorage.getItem(HOST_SECRET_STORAGE_KEY)).toBe(SECRET);
    expect(await screen.findByText("Иван Петров")).toBeInTheDocument();

    const bookingsRequest = requests.find(
      (request) =>
        request.method === "GET" && request.path === "/api/host/bookings",
    );
    expect(bookingsRequest?.headers.get("authorization")).toBe(
      `Bearer ${SECRET}`,
    );
    for (const request of requests) {
      expect(request.path).not.toContain(SECRET);
      expect(request.search).not.toContain(SECRET);
    }
    expect(
      requests
        .find((request) => request.path === "/api/event-types")
        ?.headers.get("authorization"),
    ).toBeNull();
    expect(router.state.location.href).not.toContain(SECRET);
  });

  it("renders upcoming bookings in API order with guest details, event type title and host timezone", async () => {
    sessionStorage.setItem(HOST_SECRET_STORAGE_KEY, SECRET);
    mockHostApi();
    await renderApp("/host");

    expect(await screen.findByText("Иван Петров")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Время указано в часовом поясе Хоста: Europe/Moscow (UTC+3)",
      ),
    ).toBeInTheDocument();

    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent("Звонок 30 минут");
    expect(items[0]).toHaveTextContent("Иван Петров");
    expect(items[0]).toHaveTextContent("ivan@example.com");
    expect(items[0]).toHaveTextContent("16 декабря 2026");
    expect(items[0]).toHaveTextContent("13:00");
    expect(items[0]).not.toHaveTextContent("Заметка");

    expect(items[1]).toHaveTextContent("Созвон 60 минут");
    expect(items[1]).toHaveTextContent("Анна Смирнова");
    expect(items[1]).toHaveTextContent("anna@example.com");
    expect(items[1]).toHaveTextContent("Обсудим проект");
    expect(items[1]).toHaveTextContent("17 декабря 2026");
    expect(items[1]).toHaveTextContent("14:00");
  });

  it("shows the empty state when there are no upcoming bookings", async () => {
    sessionStorage.setItem(HOST_SECRET_STORAGE_KEY, SECRET);
    mockHostApi({ bookings: () => jsonResponse({ items: [] }) });
    await renderApp("/host");

    expect(
      await screen.findByText("Предстоящих бронирований нет."),
    ).toBeInTheDocument();
  });

  it("shows a loading state while bookings are being loaded", async () => {
    sessionStorage.setItem(HOST_SECRET_STORAGE_KEY, SECRET);
    let resolveBookings: ((response: Response) => void) | undefined;
    mockHostApi({
      bookings: () =>
        new Promise<Response>((resolve) => {
          resolveBookings = resolve;
        }),
    });
    await renderApp("/host");

    expect(await screen.findByText("Загрузка...")).toBeInTheDocument();

    resolveBookings?.(jsonResponse({ items: BOOKINGS }));
    expect(await screen.findByText("Иван Петров")).toBeInTheDocument();
  });

  it("shows a load error with retry and recovers on retry", async () => {
    sessionStorage.setItem(HOST_SECRET_STORAGE_KEY, SECRET);
    let bookingsAttempts = 0;
    const { requests } = mockHostApi({
      bookings: () => {
        bookingsAttempts += 1;
        if (bookingsAttempts === 1) {
          return jsonResponse(
            {
              error: {
                code: "INTERNAL_ERROR",
                message: "Внутренняя ошибка сервера.",
              },
            },
            500,
          );
        }
        return jsonResponse({ items: BOOKINGS });
      },
    });
    const user = userEvent.setup();
    await renderApp("/host");

    expect(
      await screen.findByText(
        "Не удалось загрузить данные. Попробуйте ещё раз.",
      ),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Повторить" }));

    expect(await screen.findByText("Иван Петров")).toBeInTheDocument();
    expect(
      requests.filter((request) => request.path === "/api/host/bookings"),
    ).toHaveLength(2);
  });

  it("clears the secret and asks for it again after a 401 on the bookings list", async () => {
    sessionStorage.setItem(HOST_SECRET_STORAGE_KEY, SECRET);
    const { requests } = mockHostApi({ bookings: unauthorizedResponse });
    await renderApp("/host");

    expect(
      await screen.findByText("Требуется верный секрет Хоста."),
    ).toBeInTheDocument();
    expect(sessionStorage.getItem(HOST_SECRET_STORAGE_KEY)).toBeNull();
    expect(screen.getByLabelText("Хозяйский секрет")).toHaveAttribute(
      "type",
      "password",
    );
    expect(
      screen.queryByRole("button", { name: "Создать тип события" }),
    ).not.toBeInTheDocument();
    expect(
      requests
        .find((request) => request.path === "/api/host/bookings")
        ?.headers.get("authorization"),
    ).toBe(`Bearer ${SECRET}`);
  });

  it("shows a rate-limit message without clearing the secret on 429", async () => {
    sessionStorage.setItem(HOST_SECRET_STORAGE_KEY, SECRET);
    mockHostApi({ bookings: tooManyAttemptsResponse });
    await renderApp("/host");

    expect(
      await screen.findByText(
        "Слишком много неудачных попыток. Попробуйте позже.",
      ),
    ).toBeInTheDocument();
    expect(sessionStorage.getItem(HOST_SECRET_STORAGE_KEY)).toBe(SECRET);
    expect(
      screen.queryByText("Требуется верный секрет Хоста."),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Создать тип события" }),
    ).toBeInTheDocument();
  });

  it("creates an event type with the bearer secret, clears the form and shows success", async () => {
    sessionStorage.setItem(HOST_SECRET_STORAGE_KEY, SECRET);
    const eventType = {
      id: "2f0f1c3a-1111-4111-8111-111111111111",
      title: "Звонок 30 минут",
      description: "Обсудим проект",
      durationMinutes: 30,
    };
    const { requests } = mockHostApi({
      createEventType: () => jsonResponse(eventType, 201),
    });
    const user = userEvent.setup();
    await renderApp("/host");

    expect(await screen.findByText("Иван Петров")).toBeInTheDocument();
    await fillEventTypeForm(user, {
      title: "Звонок 30 минут",
      description: "Обсудим проект",
    });
    await user.click(
      screen.getByRole("button", { name: "Создать тип события" }),
    );

    expect(await screen.findByText("Тип события создан.")).toBeInTheDocument();

    const postRequests = requests.filter(
      (request) =>
        request.method === "POST" && request.path === "/api/event-types",
    );
    expect(postRequests).toHaveLength(1);
    expect(postRequests[0]?.headers.get("authorization")).toBe(
      `Bearer ${SECRET}`,
    );
    expect(JSON.parse(postRequests[0]?.body ?? "{}")).toEqual({
      title: "Звонок 30 минут",
      description: "Обсудим проект",
      durationMinutes: 30,
    });
    expect(screen.getByLabelText("Название")).toHaveValue("");
    expect(screen.getByLabelText("Описание")).toHaveValue("");
  });

  it("clears the secret and asks for it again after a 401 on create", async () => {
    sessionStorage.setItem(HOST_SECRET_STORAGE_KEY, SECRET);
    mockHostApi({ createEventType: unauthorizedResponse });
    const user = userEvent.setup();
    await renderApp("/host");

    expect(await screen.findByText("Иван Петров")).toBeInTheDocument();
    await fillEventTypeForm(user, { title: "Звонок", durationMinutes: "30" });
    await user.click(
      screen.getByRole("button", { name: "Создать тип события" }),
    );

    expect(
      await screen.findByText("Требуется верный секрет Хоста."),
    ).toBeInTheDocument();
    expect(sessionStorage.getItem(HOST_SECRET_STORAGE_KEY)).toBeNull();
    expect(screen.getByLabelText("Хозяйский секрет")).toHaveAttribute(
      "type",
      "password",
    );
    expect(
      screen.queryByRole("button", { name: "Создать тип события" }),
    ).not.toBeInTheDocument();
  });

  it("shows a rate-limit error on create without clearing the secret", async () => {
    sessionStorage.setItem(HOST_SECRET_STORAGE_KEY, SECRET);
    mockHostApi({ createEventType: tooManyAttemptsResponse });
    const user = userEvent.setup();
    await renderApp("/host");

    expect(await screen.findByText("Иван Петров")).toBeInTheDocument();
    await fillEventTypeForm(user, { title: "Звонок", durationMinutes: "30" });
    await user.click(
      screen.getByRole("button", { name: "Создать тип события" }),
    );

    expect(
      await screen.findByText(
        "Слишком много неудачных попыток. Попробуйте позже.",
      ),
    ).toBeInTheDocument();
    expect(sessionStorage.getItem(HOST_SECRET_STORAGE_KEY)).toBe(SECRET);
    expect(
      screen.queryByText("Требуется верный секрет Хоста."),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Создать тип события" }),
    ).toBeInTheDocument();
  });

  it("shows validation errors and keeps the secret and form values", async () => {
    sessionStorage.setItem(HOST_SECRET_STORAGE_KEY, SECRET);
    mockHostApi({
      createEventType: () =>
        jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Проверьте корректность полей запроса.",
              details: [
                {
                  field: "title",
                  message: "Название должно содержать от 1 до 120 символов.",
                },
              ],
            },
          },
          422,
        ),
    });
    const user = userEvent.setup();
    await renderApp("/host");

    expect(await screen.findByText("Иван Петров")).toBeInTheDocument();
    await fillEventTypeForm(user, { title: "   ", durationMinutes: "30" });
    await user.click(
      screen.getByRole("button", { name: "Создать тип события" }),
    );

    expect(
      await screen.findByText(
        /Название должно содержать от 1 до 120 символов\./,
      ),
    ).toBeInTheDocument();
    expect(sessionStorage.getItem(HOST_SECRET_STORAGE_KEY)).toBe(SECRET);
    expect(screen.getByLabelText("Название")).toHaveValue("   ");
    expect(
      screen.getByRole("button", { name: "Создать тип события" }),
    ).toBeEnabled();
  });

  it("shows a generic error when the create request fails with a network error", async () => {
    sessionStorage.setItem(HOST_SECRET_STORAGE_KEY, SECRET);
    mockHostApi({
      createEventType: () => Promise.reject(new TypeError("Failed to fetch")),
    });
    const user = userEvent.setup();
    await renderApp("/host");

    expect(await screen.findByText("Иван Петров")).toBeInTheDocument();
    await fillEventTypeForm(user, { title: "Звонок", durationMinutes: "30" });
    await user.click(
      screen.getByRole("button", { name: "Создать тип события" }),
    );

    expect(
      await screen.findByText(
        "Не удалось загрузить данные. Попробуйте ещё раз.",
      ),
    ).toBeInTheDocument();
    expect(sessionStorage.getItem(HOST_SECRET_STORAGE_KEY)).toBe(SECRET);
  });

  it("shows the 503 storage busy message on create and keeps the form values", async () => {
    sessionStorage.setItem(HOST_SECRET_STORAGE_KEY, SECRET);
    mockHostApi({
      createEventType: () =>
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
    await renderApp("/host");

    expect(await screen.findByText("Иван Петров")).toBeInTheDocument();
    await fillEventTypeForm(user, { title: "Звонок", durationMinutes: "30" });
    await user.click(
      screen.getByRole("button", { name: "Создать тип события" }),
    );

    expect(
      await screen.findByText(
        "Сервис временно недоступен. Попробуйте ещё раз.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Название")).toHaveValue("Звонок");
    expect(sessionStorage.getItem(HOST_SECRET_STORAGE_KEY)).toBe(SECRET);
  });

  it("keeps the host secret out of TanStack Query cache keys while sending Authorization", async () => {
    sessionStorage.setItem(HOST_SECRET_STORAGE_KEY, SECRET);
    const { requests } = mockHostApi();
    const { queryClient } = renderTestApp("/host");

    expect(await screen.findByText("Иван Петров")).toBeInTheDocument();

    const serializedKeys = JSON.stringify(
      queryClient
        .getQueryCache()
        .getAll()
        .map((query) => query.queryKey),
    );
    expect(serializedKeys).not.toContain(SECRET);
    expect(serializedKeys).toContain("listUpcomingBookings");

    const bookingsRequest = requests.find(
      (request) => request.path === "/api/host/bookings",
    );
    expect(bookingsRequest?.headers.get("authorization")).toBe(
      `Bearer ${SECRET}`,
    );
  });

  it("renders the host UTC offset for the displayed booking date", async () => {
    sessionStorage.setItem(HOST_SECRET_STORAGE_KEY, SECRET);
    mockHostApi({
      hostConfig: () => jsonResponse({ timezone: "America/New_York" }),
      bookings: () =>
        jsonResponse({
          items: [
            {
              id: "summer-booking",
              eventTypeId: EVENT_TYPES[0]?.id,
              startAt: "2026-07-15T16:00:00.000Z",
              endAt: "2026-07-15T16:30:00.000Z",
              guestName: "Летний Гость",
              guestEmail: "summer@example.com",
              guestNote: null,
              createdAt: "2026-07-01T08:00:00.000Z",
            },
          ],
        }),
    });
    await renderApp("/host");

    expect(
      await screen.findByText(
        "Время указано в часовом поясе Хоста: America/New_York (UTC-4)",
      ),
    ).toBeInTheDocument();
  });

  it("retries after a bookings network error", async () => {
    sessionStorage.setItem(HOST_SECRET_STORAGE_KEY, SECRET);
    let first = true;
    mockHostApi({
      bookings: () => {
        if (first) {
          first = false;
          return Promise.reject(new TypeError("Failed to fetch"));
        }
        return jsonResponse({ items: BOOKINGS });
      },
    });
    const user = userEvent.setup();
    await renderApp("/host");

    expect(
      await screen.findByText(
        "Не удалось загрузить данные. Попробуйте ещё раз.",
      ),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Повторить" }));
    await waitFor(() => {
      expect(screen.getByText("Иван Петров")).toBeInTheDocument();
    });
  });
});
