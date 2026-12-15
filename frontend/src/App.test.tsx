import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { createAppRouter } from "./router.ts";

async function renderApp(initialPath = "/") {
  const router = createAppRouter(
    createMemoryHistory({ initialEntries: [initialPath] }),
  );
  render(<RouterProvider router={router} />);
  return router;
}

describe("App", () => {
  it("renders the home page with brand, heading and booking CTA", async () => {
    await renderApp("/");

    expect(
      await screen.findByRole("heading", {
        name: "Записаться на звонок — в пару кликов",
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "callMe" })).toHaveAttribute(
      "href",
      "/",
    );

    const ctaLinks = screen.getAllByRole("link", {
      name: "Записаться на звонок",
    });
    expect(ctaLinks.length).toBeGreaterThan(0);
    for (const link of ctaLinks) {
      expect(link).toHaveAttribute("href", "/booking");
    }
  });

  it("navigates to the booking stub from the CTA", async () => {
    const user = userEvent.setup();
    await renderApp("/");

    const [cta] = await screen.findAllByRole("link", {
      name: "Записаться на звонок",
    });
    await user.click(cta);

    expect(
      await screen.findByRole("heading", { name: "Бронирование звонка" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Скоро здесь появится выбор свободного слота."),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "На главную" })).toHaveAttribute(
      "href",
      "/",
    );
  });

  it("renders the booking stub on direct entry", async () => {
    await renderApp("/booking");

    expect(
      await screen.findByRole("heading", { name: "Бронирование звонка" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", {
        name: "Записаться на звонок — в пару кликов",
      }),
    ).not.toBeInTheDocument();
  });
});
