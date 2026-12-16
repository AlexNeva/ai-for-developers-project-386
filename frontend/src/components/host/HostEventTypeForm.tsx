import type { FormEvent } from "react";
import type { ErrorDetail } from "@/api/queries";
import { Button } from "@/components/ui/button";

export interface EventTypeFormError {
  message: string;
  details: ErrorDetail[];
}

export function HostEventTypeForm({
  title,
  description,
  durationMinutes,
  onTitleChange,
  onDescriptionChange,
  onDurationChange,
  formError,
  success,
  isPending,
  onSubmit,
}: {
  title: string;
  description: string;
  durationMinutes: string;
  onTitleChange: (value: string) => void;
  onDescriptionChange: (value: string) => void;
  onDurationChange: (value: string) => void;
  formError: EventTypeFormError | null;
  success: boolean;
  isPending: boolean;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  return (
    <form
      noValidate
      onSubmit={onSubmit}
      className="space-y-4 rounded-xl border bg-card p-6"
    >
      <h2 className="text-xl font-semibold">Новый тип события</h2>

      <div className="space-y-2">
        <label htmlFor="event-type-title" className="block text-sm font-medium">
          Название
        </label>
        <input
          id="event-type-title"
          type="text"
          value={title}
          onChange={(event) => onTitleChange(event.target.value)}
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
          onChange={(event) => onDescriptionChange(event.target.value)}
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
          onChange={(event) => onDurationChange(event.target.value)}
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

      <Button type="submit" disabled={isPending}>
        {isPending ? "Создаём..." : "Создать тип события"}
      </Button>
    </form>
  );
}
