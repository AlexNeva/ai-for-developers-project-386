import { QueryClient } from "@tanstack/react-query";

interface QueryOverrides {
  retry?: boolean | number;
}

export function createQueryClient(overrides: QueryOverrides = {}) {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        retry: 1,
        ...overrides,
      },
      mutations: {
        retry: false,
      },
    },
  });
}
