export const LOAD_ERROR_MESSAGE =
  "Не удалось загрузить данные. Попробуйте ещё раз.";
export const UNAUTHORIZED_ERROR_MESSAGE = "Требуется верный секрет Хоста.";
export const TOO_MANY_ATTEMPTS_ERROR_MESSAGE =
  "Слишком много неудачных попыток. Попробуйте позже.";
export const SLOT_CONFLICT_ERROR_MESSAGE =
  "Это время уже занято. Выберите другой слот.";
export const STORAGE_BUSY_ERROR_MESSAGE =
  "Сервис временно недоступен. Попробуйте ещё раз.";

export interface ErrorDetail {
  field: string;
  message: string;
}

export interface ApiErrorInfo {
  code: string | null;
  message: string | null;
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
