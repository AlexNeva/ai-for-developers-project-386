import type { QueryClient } from "@tanstack/react-query";
import { listEventTypesQueryKey } from "@/api/generated/@tanstack/react-query.gen";

export function invalidateEventTypes(queryClient: QueryClient) {
  return queryClient.invalidateQueries({
    queryKey: listEventTypesQueryKey(),
  });
}
