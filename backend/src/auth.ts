import { createHash, timingSafeEqual } from "node:crypto";

function digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

export function isAuthorized(
  authorization: string | null | undefined,
  expectedSecret: string,
): boolean {
  if (typeof authorization !== "string") {
    return false;
  }

  const separator = authorization.indexOf(" ");
  if (separator <= 0) {
    return false;
  }

  const scheme = authorization.slice(0, separator);
  if (scheme.toLowerCase() !== "bearer") {
    return false;
  }

  const providedSecret = authorization.slice(separator + 1);
  return timingSafeEqual(digest(providedSecret), digest(expectedSecret));
}
