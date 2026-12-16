import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import {
  createEventTypeMutation,
  getHostConfigOptions,
  listEventTypesOptions,
  listUpcomingBookingsOptions,
} from "@/api/generated/@tanstack/react-query.gen";
import {
  invalidateEventTypes,
  mapApiError,
  UNAUTHORIZED_ERROR_MESSAGE,
} from "@/api/queries";
import { HostBookingsList } from "@/components/host/HostBookingsList";
import {
  type EventTypeFormError,
  HostEventTypeForm,
} from "@/components/host/HostEventTypeForm";
import { Button } from "@/components/ui/button";
import {
  clearHostSecret,
  getStoredHostSecret,
  storeHostSecret,
} from "@/lib/hostSecret";

function HostPage() {
  const [secret, setSecret] = useState(() => getStoredHostSecret());
  const [secretInput, setSecretInput] = useState("");
  const [secretError, setSecretError] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [durationMinutes, setDurationMinutes] = useState("30");
  const [formError, setFormError] = useState<EventTypeFormError | null>(null);
  const [success, setSuccess] = useState(false);
  const queryClient = useQueryClient();
  const createMutation = useMutation(createEventTypeMutation());

  const hasSecret = secret.length > 0;

  const bookingsQuery = useQuery({
    ...listUpcomingBookingsOptions(),
    enabled: hasSecret,
    refetchOnWindowFocus: "always",
  });
  const eventTypesQuery = useQuery({
    ...listEventTypesOptions(),
    enabled: hasSecret,
  });
  const hostConfigQuery = useQuery({
    ...getHostConfigOptions(),
    enabled: hasSecret,
  });

  const bookingsError = bookingsQuery.isError
    ? mapApiError(bookingsQuery.error)
    : null;
  const bookingsUnauthorized = bookingsError?.code === "UNAUTHORIZED";

  const resetSecret = useCallback((errorMessage: string | null) => {
    clearHostSecret();
    setSecret("");
    setSecretInput("");
    setSecretError(errorMessage);
    setFormError(null);
    setSuccess(false);
  }, []);

  useEffect(() => {
    if (!secret || !bookingsUnauthorized) {
      return;
    }
    resetSecret(UNAUTHORIZED_ERROR_MESSAGE);
  }, [secret, bookingsUnauthorized, resetSecret]);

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
    resetSecret(null);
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
      });
      setTitle("");
      setDescription("");
      setDurationMinutes("30");
      setSuccess(true);
      await invalidateEventTypes(queryClient);
    } catch (error) {
      const mapped = mapApiError(error);
      if (mapped.code === "UNAUTHORIZED") {
        resetSecret(UNAUTHORIZED_ERROR_MESSAGE);
        return;
      }
      setFormError({ message: mapped.message, details: mapped.details });
    }
  }

  const timezone = hostConfigQuery.data?.timezone;
  const eventTypeTitles = new Map(
    (eventTypesQuery.data?.items ?? []).map((eventType) => [
      eventType.id,
      eventType.title,
    ]),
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

          <HostEventTypeForm
            title={title}
            description={description}
            durationMinutes={durationMinutes}
            onTitleChange={setTitle}
            onDescriptionChange={setDescription}
            onDurationChange={setDurationMinutes}
            formError={formError}
            success={success}
            isPending={createMutation.isPending}
            onSubmit={handleCreateSubmit}
          />

          <HostBookingsList
            timezone={timezone}
            bookings={bookingsQuery.data?.items ?? []}
            eventTypeTitles={eventTypeTitles}
            dataError={dataError}
            isPending={dataPending}
            isFetching={dataFetching}
            isUnauthorized={bookingsUnauthorized}
            onRetry={retryDataLoad}
          />
        </div>
      )}
    </section>
  );
}

export default HostPage;
