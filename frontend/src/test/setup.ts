import "@testing-library/jest-dom/vitest";

const NativeRequest = globalThis.Request;
const TEST_ORIGIN = "http://localhost";

function resolveRequestInput(input: RequestInfo | URL): RequestInfo | URL {
  if (typeof input !== "string") {
    return input;
  }
  try {
    new URL(input);
    return input;
  } catch {
    return new URL(input, TEST_ORIGIN).toString();
  }
}

class RelativeUrlRequest extends NativeRequest {
  constructor(input: RequestInfo | URL, init?: RequestInit) {
    super(resolveRequestInput(input), init);
  }
}

globalThis.Request = RelativeUrlRequest;
