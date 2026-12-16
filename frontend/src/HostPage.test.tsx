import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HOST_SECRET_STORAGE_KEY } from "@/lib/hostSecret";
import { jsonResponse, mockFetch } from "./test/fetchMock.ts";
import { renderTestApp } from "./test/renderApp.tsx";

const renderApp = (initialPath = "/host") => renderTestApp(initialPath).router;

const SECRET = "s".repeat(32);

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
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

describe("/host", () => {
  it("asks for the host secret and stores it in sessionStorage", async () => {
    mockFetch(() =>
      jsonResponse({ error: { code: "NOT_FOUND", message: "not found" } }, 404),
    );
    const user = userEvent.setup();
    const router = await renderApp("/host");

    expect(
      await screen.findByRole("heading", { name: "Панель Хоста" }),
    ).toBeInTheDocument();

    const secretInput = screen.getByLabelText("Хозяйский секрет");
    expect(secretInput).toHaveAttribute("type", "password");
    await user.type(secretInput, SECRET);
    await user.click(screen.getByRole("button", { name: "Войти" }));

    expect(sessionStorage.getItem(HOST_SECRET_STORAGE_KEY)).toBe(SECRET);
    expect(
      await screen.findByRole("button", { name: "Создать тип события" }),
    ).toBeInTheDocument();
    expect(router.state.location.href).not.toContain(SECRET);
  });

  it("creates an event type with the bearer secret, clears the form and shows success", async () => {
    sessionStorage.setItem(HOST_SECRET_STORAGE_KEY, SECRET);
    const eventType = {
      id: "2f0f1c3a-1111-4111-8111-111111111111",
      title: "Звонок 30 минут",
      description: "Обсудим проект",
      durationMinutes: 30,
    };
    const { requests } = mockFetch((request) => {
      if (request.path === "/api/event-types" && request.method === "POST") {
        return jsonResponse(eventType, 201);
      }
      return jsonResponse(
        { error: { code: "NOT_FOUND", message: "not found" } },
        404,
      );
    });
    const user = userEvent.setup();
    await renderApp("/host");

    await fillEventTypeForm(user, {
      title: "Звонок 30 минут",
      description: "Обсудим проект",
    });
    await user.click(
      screen.getByRole("button", { name: "Создать тип события" }),
    );

    expect(await screen.findByText("Тип события создан.")).toBeInTheDocument();

    expect(requests).toHaveLength(1);
    expect(requests[0]?.headers.get("authorization")).toBe(`Bearer ${SECRET}`);
    expect(JSON.parse(requests[0]?.body ?? "{}")).toEqual({
      title: "Звонок 30 минут",
      description: "Обсудим проект",
      durationMinutes: 30,
    });
    expect(screen.getByLabelText("Название")).toHaveValue("");
    expect(screen.getByLabelText("Описание")).toHaveValue("");
  });

  it("clears the secret and asks for it again after 401", async () => {
    sessionStorage.setItem(HOST_SECRET_STORAGE_KEY, SECRET);
    mockFetch((request) => {
      if (request.path === "/api/event-types" && request.method === "POST") {
        return jsonResponse(
          {
            error: {
              code: "UNAUTHORIZED",
              message: "Требуется верный секрет Хоста.",
            },
          },
          401,
        );
      }
      return jsonResponse(
        { error: { code: "NOT_FOUND", message: "not found" } },
        404,
      );
    });
    const user = userEvent.setup();
    await renderApp("/host");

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

  it("shows validation errors and keeps the secret and form values", async () => {
    sessionStorage.setItem(HOST_SECRET_STORAGE_KEY, SECRET);
    mockFetch((request) => {
      if (request.path === "/api/event-types" && request.method === "POST") {
        return jsonResponse(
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
        );
      }
      return jsonResponse(
        { error: { code: "NOT_FOUND", message: "not found" } },
        404,
      );
    });
    const user = userEvent.setup();
    await renderApp("/host");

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
    mockFetch(() => Promise.reject(new TypeError("Failed to fetch")));
    const user = userEvent.setup();
    await renderApp("/host");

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
});
