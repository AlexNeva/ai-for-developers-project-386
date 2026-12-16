import { QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { render } from "@testing-library/react";
import { createQueryClient } from "@/lib/queryClient";
import { createAppRouter } from "@/router";

export function renderTestApp(initialPath = "/") {
  const queryClient = createQueryClient({ retry: false });
  const router = createAppRouter(
    createMemoryHistory({ initialEntries: [initialPath] }),
  );

  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );

  return { router, queryClient };
}
