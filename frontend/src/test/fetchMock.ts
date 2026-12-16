import { vi } from "vitest";

export interface RecordedRequest {
  method: string;
  path: string;
  search: string;
  headers: Headers;
  body: string | null;
}

export type FetchHandler = (
  request: RecordedRequest,
) => Response | Promise<Response>;

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

export function mockFetch(handler: FetchHandler) {
  const requests: RecordedRequest[] = [];

  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const request =
        input instanceof Request ? input : new Request(input, init);
      const url = new URL(request.url, "http://localhost");
      const body =
        request.method === "GET" || request.method === "HEAD"
          ? null
          : await request.clone().text();
      const recorded: RecordedRequest = {
        method: request.method,
        path: url.pathname,
        search: url.search,
        headers: request.headers,
        body,
      };
      requests.push(recorded);
      return handler(recorded);
    },
  );

  vi.stubGlobal("fetch", fetchMock);

  return { fetchMock, requests };
}
