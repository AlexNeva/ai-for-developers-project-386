import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { jsonResponse, mockFetch } from "./test/fetchMock.ts";
import { renderTestApp } from "./test/renderApp.tsx";

const renderApp = (initialPath = "/") => renderTestApp(initialPath).router;

const eventTypes = [
  {
    id: "2f0f1c3a-1111-4111-8111-111111111111",
    title: "Звонок 30 минут",
    description: "Обсудим проект",
    durationMinutes: 30,
  },
  {
    id: "3f0f1c3a-2222-4222-8222-222222222222",
    title: "Консультация 60 минут",
    description: "",
    durationMinutes: 60,
  },
];

afterEach(() => {
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

describe("public event types page", () => {
  it("shows a loading state and then event type cards", async () => {
    let resolveList: ((response: Response) => void) | undefined;
    mockFetch((request) => {
      if (request.path === "/api/event-types" && request.method === "GET") {
        return new Promise<Response>((resolve) => {
          resolveList = resolve;
        });
      }
      return jsonResponse(
        { error: { code: "NOT_FOUND", message: "not found" } },
        404,
      );
    });

    await renderApp("/");

    expect(await screen.findByText("Загрузка...")).toBeInTheDocument();

    resolveList?.(jsonResponse({ items: eventTypes }));

    expect(
      await screen.findByRole("heading", { name: "Звонок 30 минут" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Обсудим проект")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Консультация 60 минут" }),
    ).toBeInTheDocument();
    expect(screen.getByText("30 минут")).toBeInTheDocument();
    expect(screen.getByText("60 минут")).toBeInTheDocument();
    expect(screen.queryByText("Загрузка...")).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Звонок 30 минут/ }),
    ).toHaveAttribute("href", `/book/${eventTypes[0]?.id}`);
  });

  it("shows the empty state when there are no event types", async () => {
    mockFetch(() => jsonResponse({ items: [] }));

    await renderApp("/");

    expect(
      await screen.findByText("Пока нет доступных типов событий."),
    ).toBeInTheDocument();
  });

  it("shows an error state with retry that reloads the list", async () => {
    let attempt = 0;
    mockFetch(() => {
      attempt += 1;
      if (attempt === 1) {
        return jsonResponse(
          { error: { code: "INTERNAL_ERROR", message: "boom" } },
          500,
        );
      }
      return jsonResponse({ items: eventTypes });
    });
    const user = userEvent.setup();

    await renderApp("/");

    expect(
      await screen.findByText(
        "Не удалось загрузить данные. Попробуйте ещё раз.",
      ),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Повторить" }));

    expect(
      await screen.findByRole("heading", { name: "Звонок 30 минут" }),
    ).toBeInTheDocument();
    expect(attempt).toBe(2);
  });

  it("navigates to the booking page when a card is clicked", async () => {
    mockFetch((request) => {
      if (request.path === "/api/event-types") {
        return jsonResponse({ items: eventTypes });
      }
      if (request.path === "/api/host-config") {
        return jsonResponse({ timezone: "Europe/Moscow" });
      }
      if (request.path === `/api/event-types/${eventTypes[0]?.id}/slots`) {
        return jsonResponse({ timezone: "Europe/Moscow", slots: [] });
      }
      if (request.path === `/api/event-types/${eventTypes[0]?.id}`) {
        return jsonResponse(eventTypes[0]);
      }
      return jsonResponse(
        { error: { code: "NOT_FOUND", message: "not found" } },
        404,
      );
    });
    const user = userEvent.setup();
    const router = await renderApp("/");

    await user.click(
      await screen.findByRole("link", { name: /Звонок 30 минут/ }),
    );

    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/book/${eventTypes[0]?.id}`);
    });
    expect(
      await screen.findByRole("heading", { name: "Звонок 30 минут" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Обсудим проект")).toBeInTheDocument();
    expect(
      screen.queryByText("Пока нет доступных типов событий."),
    ).not.toBeInTheDocument();
  });

  it("provides navigation links between the public page and /host", async () => {
    mockFetch((request) => {
      if (request.path === "/api/event-types") {
        return jsonResponse({ items: [] });
      }
      return jsonResponse(
        { error: { code: "NOT_FOUND", message: "not found" } },
        404,
      );
    });
    const user = userEvent.setup();
    const router = await renderApp("/");

    const hostLink = await screen.findByRole("link", { name: "Хост" });
    expect(hostLink).toHaveAttribute("href", "/host");
    await user.click(hostLink);

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/host");
    });
    expect(
      await screen.findByRole("heading", { name: "Панель Хоста" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Типы событий" })).toHaveAttribute(
      "href",
      "/",
    );
  });

  it("redirects the legacy /booking placeholder to the home page", async () => {
    mockFetch(() => jsonResponse({ items: eventTypes }));
    const router = await renderApp("/booking");

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/");
    });
    expect(
      await screen.findByRole("heading", { name: "Звонок 30 минут" }),
    ).toBeInTheDocument();
  });

  it("shows an error with retry on direct entry to /book/$eventTypeId", async () => {
    let eventTypeAttempts = 0;
    mockFetch((request) => {
      if (request.path === "/api/host-config") {
        return jsonResponse({ timezone: "Europe/Moscow" });
      }
      if (request.path.endsWith("/slots")) {
        return jsonResponse({ timezone: "Europe/Moscow", slots: [] });
      }
      if (request.path === `/api/event-types/${eventTypes[0]?.id}`) {
        eventTypeAttempts += 1;
        if (eventTypeAttempts === 1) {
          return jsonResponse(
            { error: { code: "INTERNAL_ERROR", message: "boom" } },
            500,
          );
        }
        return jsonResponse(eventTypes[0]);
      }
      return jsonResponse(
        { error: { code: "NOT_FOUND", message: "not found" } },
        404,
      );
    });
    const user = userEvent.setup();
    await renderApp(`/book/${eventTypes[0]?.id}`);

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
      await screen.findByText(
        "Время указано в часовом поясе Хоста: Europe/Moscow (UTC+3)",
      ),
    ).toBeInTheDocument();
    expect(eventTypeAttempts).toBe(2);
  });
});
