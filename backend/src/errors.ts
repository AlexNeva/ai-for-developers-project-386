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
