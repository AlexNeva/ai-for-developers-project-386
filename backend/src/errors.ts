export type AppErrorCode =
  | "VALIDATION_ERROR"
  | "UNAUTHORIZED"
  | "TOO_MANY_ATTEMPTS"
  | "EVENT_TYPE_NOT_FOUND"
  | "SLOT_INVALID"
  | "SLOT_CONFLICT"
  | "STORAGE_BUSY"
  | "NOT_FOUND"
  | "INTERNAL_ERROR";

export interface ErrorDetail {
  field: string;
  message: string;
}

export interface ErrorEnvelope {
  error: {
    code: AppErrorCode;
    message: string;
    details?: ErrorDetail[];
  };
}

export const FIXED_ERROR_MESSAGES = {
  UNAUTHORIZED: "Требуется верный секрет Хоста.",
  TOO_MANY_ATTEMPTS: "Слишком много неудачных попыток. Попробуйте позже.",
  SLOT_CONFLICT: "Это время уже занято. Выберите другой слот.",
  STORAGE_BUSY: "Сервис временно недоступен. Попробуйте ещё раз.",
} as const;

export const VALIDATION_ERROR_MESSAGE = "Проверьте корректность полей запроса.";

export function errorBody(
  code: AppErrorCode,
  message: string,
  details?: ErrorDetail[],
): ErrorEnvelope {
  if (details && details.length > 0) {
    return { error: { code, message, details } };
  }
  return { error: { code, message } };
}

export class AppError extends Error {
  readonly status: number;
  readonly code: AppErrorCode;
  readonly details?: ErrorDetail[];

  constructor(
    status: number,
    code: AppErrorCode,
    message: string,
    details?: ErrorDetail[],
  ) {
    super(message);
    this.name = "AppError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function sqliteErrorInfo(error: unknown): {
  code: string | null;
  errno: number | null;
  message: string;
} {
  if (typeof error !== "object" || error === null) {
    return { code: null, errno: null, message: String(error) };
  }

  const { code, errno, message } = error as {
    code?: unknown;
    errno?: unknown;
    message?: unknown;
  };

  return {
    code: typeof code === "string" ? code : null,
    errno: typeof errno === "number" ? errno : null,
    message: typeof message === "string" ? message : "",
  };
}

export function isStorageBusyError(error: unknown): boolean {
  const { code, errno, message } = sqliteErrorInfo(error);
  return (
    code === "SQLITE_BUSY" ||
    code === "SQLITE_BUSY_SNAPSHOT" ||
    errno === 5 ||
    errno === 517 ||
    message.includes("SQLITE_BUSY") ||
    message.includes("database is locked")
  );
}

export function validationError(
  details: ErrorDetail[],
  message = VALIDATION_ERROR_MESSAGE,
): AppError {
  return new AppError(422, "VALIDATION_ERROR", message, details);
}

export function unauthorizedError(): AppError {
  return new AppError(401, "UNAUTHORIZED", FIXED_ERROR_MESSAGES.UNAUTHORIZED);
}

export function tooManyAttemptsError(): AppError {
  return new AppError(
    429,
    "TOO_MANY_ATTEMPTS",
    FIXED_ERROR_MESSAGES.TOO_MANY_ATTEMPTS,
  );
}

export function eventTypeNotFoundError(): AppError {
  return new AppError(404, "EVENT_TYPE_NOT_FOUND", "Тип события не найден.");
}

export function slotInvalidError(): AppError {
  return new AppError(
    422,
    "SLOT_INVALID",
    "Выбранное время недоступно для бронирования.",
  );
}

export function slotConflictError(): AppError {
  return new AppError(409, "SLOT_CONFLICT", FIXED_ERROR_MESSAGES.SLOT_CONFLICT);
}

export function storageBusyError(): AppError {
  return new AppError(503, "STORAGE_BUSY", FIXED_ERROR_MESSAGES.STORAGE_BUSY);
}

export function notFoundError(): AppError {
  return new AppError(404, "NOT_FOUND", "Маршрут не найден.");
}
