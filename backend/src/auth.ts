import { createHash, timingSafeEqual } from "node:crypto";
import type { Clock } from "./clock";
import { tooManyAttemptsError, unauthorizedError } from "./errors";

const FAILED_ATTEMPTS_WINDOW_MS = 60_000;
const MAX_FAILED_ATTEMPTS = 10;

interface RequestIpServer {
  requestIP(request: Request): { address?: string } | null | undefined;
}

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

export function resolveClientIp(
  request: Request,
  server?: RequestIpServer | null,
): string {
  const serverIp = server?.requestIP?.(request)?.address;
  if (serverIp) {
    return serverIp;
  }

  const forwardedFor = request.headers.get("x-forwarded-for");
  if (forwardedFor) {
    const first = forwardedFor.split(",")[0]?.trim();
    if (first) {
      return first;
    }
  }

  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) {
    return realIp;
  }

  return "unknown";
}

export function createHostAuthorizer(expectedSecret: string, clock: Clock) {
  const failedAttemptsByIp = new Map<string, number[]>();
  const PRUNE_EVERY_REQUESTS = 64;
  let requestsSincePrune = 0;

  function pruneExpiredEntries(nowMs: number): void {
    for (const [ip, attempts] of failedAttemptsByIp) {
      const hasRecent = attempts.some(
        (attemptMs) => nowMs - attemptMs < FAILED_ATTEMPTS_WINDOW_MS,
      );
      if (!hasRecent) {
        failedAttemptsByIp.delete(ip);
      }
    }
  }

  return function authorizeHostRequest(
    request: Request,
    server?: RequestIpServer | null,
  ): void {
    const clientIp = resolveClientIp(request, server);
    const nowMs = clock.now().getTime();

    requestsSincePrune += 1;
    if (requestsSincePrune >= PRUNE_EVERY_REQUESTS) {
      requestsSincePrune = 0;
      pruneExpiredEntries(nowMs);
    }

    const recentAttempts = (failedAttemptsByIp.get(clientIp) ?? []).filter(
      (attemptMs) => nowMs - attemptMs < FAILED_ATTEMPTS_WINDOW_MS,
    );
    if (recentAttempts.length === 0) {
      failedAttemptsByIp.delete(clientIp);
    } else {
      failedAttemptsByIp.set(clientIp, recentAttempts);
    }

    if (recentAttempts.length >= MAX_FAILED_ATTEMPTS) {
      throw tooManyAttemptsError();
    }

    if (!isAuthorized(request.headers.get("authorization"), expectedSecret)) {
      recentAttempts.push(nowMs);
      failedAttemptsByIp.set(clientIp, recentAttempts);
      throw unauthorizedError();
    }

    failedAttemptsByIp.delete(clientIp);
  };
}
