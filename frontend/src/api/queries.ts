import type { QueryClient } from "@tanstack/react-query";
import { listEventTypesQueryKey } from "@/api/generated/@tanstack/react-query.gen";

export const GENERIC_ERROR_MESSAGE =
  "Не удалось загрузить данные. Попробуйте ещё раз.";
export const UNAUTHORIZED_ERROR_MESSAGE = "Требуется верный секрет Хоста.";
export const TOO_MANY_ATTEMPTS_ERROR_MESSAGE =
  "Слишком много неудачных попыток. Попробуйте позже.";
export const SLOT_CONFLICT_ERROR_MESSAGE =
  "Это время уже занято. Выберите другой слот.";
export const STORAGE_BUSY_ERROR_MESSAGE =
  "Сервис временно недоступен. Попробуйте ещё раз.";
export const VALIDATION_ERROR_FALLBACK_MESSAGE =
  "Проверьте корректность полей запроса.";

export interface ErrorDetail {
  field: string;
  message: string;
}

export interface ApiErrorInfo {
  code: string | null;
  message: string | null;
  details: ErrorDetail[];
}

export interface MappedApiError {
  code: string | null;
  message: string;
  details: ErrorDetail[];
}

function isErrorDetail(value: unknown): value is ErrorDetail {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { field?: unknown }).field === "string" &&
    typeof (value as { message?: unknown }).message === "string"
  );
}

export function readApiError(error: unknown): ApiErrorInfo {
  if (typeof error === "object" && error !== null && "error" in error) {
    const envelope = (error as { error?: unknown }).error;
    if (typeof envelope === "object" && envelope !== null) {
      const { code, message, details } = envelope as {
        code?: unknown;
        message?: unknown;
        details?: unknown;
      };
      return {
        code: typeof code === "string" ? code : null,
        message: typeof message === "string" ? message : null,
        details: Array.isArray(details) ? details.filter(isErrorDetail) : [],
      };
    }
  }

  return { code: null, message: null, details: [] };
}

export function mapApiError(error: unknown): MappedApiError {
  const info = readApiError(error);
  switch (info.code) {
    case "UNAUTHORIZED":
      return {
        code: info.code,
        message: UNAUTHORIZED_ERROR_MESSAGE,
        details: [],
      };
    case "TOO_MANY_ATTEMPTS":
      return {
        code: info.code,
        message: TOO_MANY_ATTEMPTS_ERROR_MESSAGE,
        details: [],
      };
    case "VALIDATION_ERROR":
      return {
        code: info.code,
        message: info.message ?? VALIDATION_ERROR_FALLBACK_MESSAGE,
        details: info.details,
      };
    case "SLOT_CONFLICT":
      return {
        code: info.code,
        message: SLOT_CONFLICT_ERROR_MESSAGE,
        details: [],
      };
    case "STORAGE_BUSY":
      return {
        code: info.code,
        message: STORAGE_BUSY_ERROR_MESSAGE,
        details: [],
      };
    default:
      return { code: info.code, message: GENERIC_ERROR_MESSAGE, details: [] };
  }
}

export function invalidateEventTypes(queryClient: QueryClient) {
  return queryClient.invalidateQueries({
    queryKey: listEventTypesQueryKey(),
  });
}
