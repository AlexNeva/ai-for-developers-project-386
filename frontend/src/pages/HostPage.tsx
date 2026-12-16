import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useEffect, useState } from "react";
import {
  type ApiErrorInfo,
  type ErrorDetail,
  LOAD_ERROR_MESSAGE,
  readApiError,
  STORAGE_BUSY_ERROR_MESSAGE,
  TOO_MANY_ATTEMPTS_ERROR_MESSAGE,
  UNAUTHORIZED_ERROR_MESSAGE,
} from "@/api/errors";
import {
  createEventTypeMutation,
  getHostConfigOptions,
  listEventTypesOptions,
  listUpcomingBookingsOptions,
} from "@/api/generated/@tanstack/react-query.gen";
import { invalidateEventTypes } from "@/api/queries";
import { Button } from "@/components/ui/button";
import {
  formatHostDateFromInstant,
  formatHostTime,
  formatUtcOffset,
} from "@/lib/datetime";
import {
  clearHostSecret,
  getStoredHostSecret,
  storeHostSecret,
} from "@/lib/hostSecret";

interface FormError {
  message: string;
  details: ErrorDetail[];
}

function hostTimezoneLabel(timezone: string) {
  return `Время указано в часовом поясе Хоста: ${timezone} (${formatUtcOffset(timezone)})`;
}

function loadErrorMessage(info: ApiErrorInfo): string {
  if (info.code === "TOO_MANY_ATTEMPTS") {
    return TOO_MANY_ATTEMPTS_ERROR_MESSAGE;
  }
  if (info.code === "STORAGE_BUSY") {
    return STORAGE_BUSY_ERROR_MESSAGE;
  }
  return LOAD_ERROR_MESSAGE;
}

function HostPage() {
  const [secret, setSecret] = useState(() => getStoredHostSecret());
  const [secretInput, setSecretInput] = useState("");
  const [secretError, setSecretError] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [durationMinutes, setDurationMinutes] = useState("30");
  const [formError, setFormError] = useState<FormError | null>(null);
  const [success, setSuccess] = useState(false);
  const queryClient = useQueryClient();
  const createMutation = useMutation(createEventTypeMutation());

  const hasSecret = secret.length > 0;

  const bookingsQuery = useQuery({
    ...listUpcomingBookingsOptions({
      headers: {
        Authorization: `Bearer ${secret}`,
      },
    }),
    enabled: hasSecret,
  });
  const eventTypesQuery = useQuery({
    ...listEventTypesOptions(),
    enabled: hasSecret,
  });
  const hostConfigQuery = useQuery({
    ...getHostConfigOptions(),
    enabled: hasSecret,
  });

  const bookingsErrorInfo = bookingsQuery.isError
    ? readApiError(bookingsQuery.error)
    : null;
  const bookingsUnauthorized = bookingsErrorInfo?.code === "UNAUTHORIZED";

  useEffect(() => {
    if (!secret || !bookingsUnauthorized) {
      return;
    }
    clearHostSecret();
    setSecret("");
    setSecretInput("");
    setSecretError(UNAUTHORIZED_ERROR_MESSAGE);
    setFormError(null);
    setSuccess(false);
  }, [secret, bookingsUnauthorized]);

  function handleSecretSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    storeHostSecret(secretInput);
    setSecret(secretInput);
    setSecretInput("");
    setSecretError(null);
    setFormError(null);
    setSuccess(false);
  }

  function handleForgetSecret() {
    clearHostSecret();
    setSecret("");
    setSecretInput("");
    setSecretError(null);
    setFormError(null);
    setSuccess(false);
  }

  async function handleCreateSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    setSuccess(false);

    try {
      await createMutation.mutateAsync({
        body: {
          title,
          description,
          durationMinutes: Number(durationMinutes),
        },
        headers: {
          Authorization: `Bearer ${secret}`,
        },
      });
      setTitle("");
      setDescription("");
      setDurationMinutes("30");
      setSuccess(true);
      await invalidateEventTypes(queryClient);
    } catch (error) {
      const info = readApiError(error);
      if (info.code === "UNAUTHORIZED") {
        clearHostSecret();
        setSecret("");
        setSecretInput("");
        setSecretError(UNAUTHORIZED_ERROR_MESSAGE);
        return;
      }
      if (info.code === "VALIDATION_ERROR") {
        setFormError({
          message: info.message ?? "Проверьте корректность полей запроса.",
          details: info.details,
        });
        return;
      }
      if (info.code === "TOO_MANY_ATTEMPTS") {
        setFormError({
          message: info.message ?? TOO_MANY_ATTEMPTS_ERROR_MESSAGE,
          details: [],
        });
        return;
      }
      setFormError({ message: LOAD_ERROR_MESSAGE, details: [] });
    }
  }

  const timezone = hostConfigQuery.data?.timezone;
  const eventTypeTitles = new Map(
    (eventTypesQuery.data?.items ?? []).map((eventType) => [
      eventType.id,
      eventType.title,
    ]),
  );
  const sortedBookings = [...(bookingsQuery.data?.items ?? [])].sort(
    (left, right) => {
      const byStart = Date.parse(left.startAt) - Date.parse(right.startAt);
      if (byStart !== 0) {
        return byStart;
      }
      if (left.id < right.id) {
        return -1;
      }
      if (left.id > right.id) {
        return 1;
      }
      return 0;
    },
  );
  const dataError =
    bookingsQuery.error ?? hostConfigQuery.error ?? eventTypesQuery.error;
  const dataPending =
    bookingsQuery.isPending ||
    eventTypesQuery.isPending ||
    hostConfigQuery.isPending;
  const dataFetching =
    bookingsQuery.isFetching ||
    eventTypesQuery.isFetching ||
    hostConfigQuery.isFetching;

  function retryDataLoad() {
    void Promise.all([
      bookingsQuery.refetch(),
      eventTypesQuery.refetch(),
      hostConfigQuery.refetch(),
    ]);
  }

  return (
    <section className="mx-auto w-full max-w-2xl px-4 py-12 sm:px-6">
      <h1 className="text-3xl font-bold tracking-tight">Панель Хоста</h1>

      {!hasSecret ? (
        <form
          onSubmit={handleSecretSubmit}
          className="mt-8 max-w-md space-y-4 rounded-xl border bg-card p-6"
        >
          <div className="space-y-2">
            <label htmlFor="host-secret" className="block text-sm font-medium">
              Хозяйский секрет
            </label>
            <input
              id="host-secret"
              type="password"
              autoComplete="off"
              value={secretInput}
              onChange={(event) => setSecretInput(event.target.value)}
              className="h-9 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
            />
          </div>
          {secretError ? (
            <p role="alert" className="text-sm text-destructive">
              {secretError}
            </p>
          ) : null}
          <Button type="submit">Войти</Button>
        </form>
      ) : (
        <div className="mt-8 space-y-6">
          <div className="flex items-center justify-between gap-4">
            <p className="text-sm text-muted-foreground">
              Секрет хранится только в этой вкладке.
            </p>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={handleForgetSecret}
            >
              Сменить секрет
            </Button>
          </div>

          <form
            noValidate
            onSubmit={handleCreateSubmit}
            className="space-y-4 rounded-xl border bg-card p-6"
          >
            <h2 className="text-xl font-semibold">Новый тип события</h2>

            <div className="space-y-2">
              <label
                htmlFor="event-type-title"
                className="block text-sm font-medium"
              >
                Название
              </label>
              <input
                id="event-type-title"
                type="text"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                className="h-9 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
              />
            </div>

            <div className="space-y-2">
              <label
                htmlFor="event-type-description"
                className="block text-sm font-medium"
              >
                Описание
              </label>
              <textarea
                id="event-type-description"
                rows={3}
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
              />
            </div>

            <div className="space-y-2">
              <label
                htmlFor="event-type-duration"
                className="block text-sm font-medium"
              >
                Длительность, минут
              </label>
              <input
                id="event-type-duration"
                type="number"
                min={15}
                max={240}
                step={15}
                value={durationMinutes}
                onChange={(event) => setDurationMinutes(event.target.value)}
                className="h-9 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
              />
            </div>

            {formError ? (
              <div
                role="alert"
                className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm"
              >
                <p>{formError.message}</p>
                {formError.details.length > 0 ? (
                  <ul className="mt-2 list-disc pl-5">
                    {formError.details.map((detail) => (
                      <li key={`${detail.field}:${detail.message}`}>
                        {detail.message}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}

            {success ? (
              <p role="status" className="text-sm text-primary">
                Тип события создан.
              </p>
            ) : null}

            <Button type="submit" disabled={createMutation.isPending}>
              {createMutation.isPending ? "Создаём..." : "Создать тип события"}
            </Button>
          </form>

          <section className="space-y-4 rounded-xl border bg-card p-6">
            <h2 className="text-xl font-semibold">Предстоящие бронирования</h2>

            {timezone ? (
              <p className="text-sm text-muted-foreground">
                {hostTimezoneLabel(timezone)}
              </p>
            ) : null}

            {bookingsUnauthorized ? null : dataPending ? (
              <p role="status" className="text-muted-foreground">
                Загрузка...
              </p>
            ) : dataError || !timezone ? (
              <div
                role="alert"
                className="flex flex-col items-center gap-4 rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-center"
              >
                <p>
                  {dataError
                    ? loadErrorMessage(readApiError(dataError))
                    : LOAD_ERROR_MESSAGE}
                </p>
                <Button
                  type="button"
                  variant="outline"
                  disabled={dataFetching}
                  onClick={retryDataLoad}
                >
                  Повторить
                </Button>
              </div>
            ) : sortedBookings.length === 0 ? (
              <p className="text-center text-muted-foreground">
                Предстоящих бронирований нет.
              </p>
            ) : (
              <ul className="space-y-3">
                {sortedBookings.map((booking) => (
                  <li
                    key={booking.id}
                    className="rounded-lg border bg-background p-4"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <h3 className="font-semibold">
                        {eventTypeTitles.get(booking.eventTypeId) ??
                          booking.eventTypeId}
                      </h3>
                      <p className="text-sm text-muted-foreground">
                        <time dateTime={booking.startAt}>
                          {formatHostDateFromInstant(booking.startAt, timezone)}
                          , {formatHostTime(booking.startAt, timezone)}
                        </time>
                      </p>
                    </div>
                    <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
                      <dt className="text-muted-foreground">Гость</dt>
                      <dd>{booking.guestName}</dd>
                      <dt className="text-muted-foreground">Email</dt>
                      <dd>{booking.guestEmail}</dd>
                      {booking.guestNote ? (
                        <>
                          <dt className="text-muted-foreground">Заметка</dt>
                          <dd>{booking.guestNote}</dd>
                        </>
                      ) : null}
                    </dl>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </section>
  );
}

export default HostPage;
