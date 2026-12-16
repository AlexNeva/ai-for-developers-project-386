import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import {
  type ErrorDetail,
  LOAD_ERROR_MESSAGE,
  readApiError,
  UNAUTHORIZED_ERROR_MESSAGE,
} from "@/api/errors";
import { createEventTypeMutation } from "@/api/generated/@tanstack/react-query.gen";
import { invalidateEventTypes } from "@/api/queries";
import { Button } from "@/components/ui/button";
import {
  clearHostSecret,
  getStoredHostSecret,
  storeHostSecret,
} from "@/lib/hostSecret";

interface FormError {
  message: string;
  details: ErrorDetail[];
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
      setFormError({ message: LOAD_ERROR_MESSAGE, details: [] });
    }
  }

  return (
    <section className="mx-auto w-full max-w-2xl px-4 py-12 sm:px-6">
      <h1 className="text-3xl font-bold tracking-tight">Панель Хоста</h1>

      {!secret ? (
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
        </div>
      )}
    </section>
  );
}

export default HostPage;
