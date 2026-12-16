import type { FormEvent } from "react";
import type { ErrorDetail } from "@/api/queries";
import { Button } from "@/components/ui/button";

export interface SubmitErrorState {
  message: string | null;
  details: ErrorDetail[];
}

export interface GuestFormValues {
  guestName: string;
  guestEmail: string;
  guestNote: string;
}

function FieldError({ id, messages }: { id: string; messages: string[] }) {
  if (messages.length === 0) {
    return null;
  }

  return (
    <>
      {messages.map((message) => (
        <p key={message} id={id} className="text-sm text-destructive">
          {message}
        </p>
      ))}
    </>
  );
}

export function GuestBookingForm({
  values,
  onChange,
  selectedSlot,
  isPending,
  submitError,
  onSubmit,
}: {
  values: GuestFormValues;
  onChange: (field: keyof GuestFormValues, value: string) => void;
  selectedSlot: string | null;
  isPending: boolean;
  submitError: SubmitErrorState | null;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const fieldErrors = (field: string) =>
    (submitError?.details ?? [])
      .filter((detail) => detail.field === field)
      .map((detail) => detail.message);

  const guestNameErrors = fieldErrors("guestName");
  const guestEmailErrors = fieldErrors("guestEmail");
  const guestNoteErrors = fieldErrors("guestNote");
  const otherErrors = (submitError?.details ?? []).filter(
    (detail) =>
      detail.field !== "guestName" &&
      detail.field !== "guestEmail" &&
      detail.field !== "guestNote",
  );

  return (
    <form
      noValidate
      onSubmit={onSubmit}
      className="mt-8 space-y-4 rounded-xl border bg-card p-6"
    >
      <h2 className="text-xl font-semibold">Данные Гостя</h2>

      <div className="space-y-2">
        <label htmlFor="guest-name" className="block text-sm font-medium">
          Имя
        </label>
        <input
          id="guest-name"
          name="guestName"
          type="text"
          value={values.guestName}
          aria-invalid={guestNameErrors.length > 0}
          aria-describedby={
            guestNameErrors.length > 0 ? "guest-name-error" : undefined
          }
          onChange={(event) => onChange("guestName", event.target.value)}
          className="h-9 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
        />
        <FieldError id="guest-name-error" messages={guestNameErrors} />
      </div>

      <div className="space-y-2">
        <label htmlFor="guest-email" className="block text-sm font-medium">
          Email
        </label>
        <input
          id="guest-email"
          name="guestEmail"
          type="email"
          value={values.guestEmail}
          aria-invalid={guestEmailErrors.length > 0}
          aria-describedby={
            guestEmailErrors.length > 0 ? "guest-email-error" : undefined
          }
          onChange={(event) => onChange("guestEmail", event.target.value)}
          className="h-9 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
        />
        <FieldError id="guest-email-error" messages={guestEmailErrors} />
      </div>

      <div className="space-y-2">
        <label htmlFor="guest-note" className="block text-sm font-medium">
          Заметка
        </label>
        <textarea
          id="guest-note"
          name="guestNote"
          rows={3}
          value={values.guestNote}
          aria-invalid={guestNoteErrors.length > 0}
          aria-describedby={
            guestNoteErrors.length > 0 ? "guest-note-error" : undefined
          }
          onChange={(event) => onChange("guestNote", event.target.value)}
          className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
        />
        <FieldError id="guest-note-error" messages={guestNoteErrors} />
      </div>

      {submitError ? (
        <div
          role="alert"
          className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm"
        >
          {submitError.message ? <p>{submitError.message}</p> : null}
          {otherErrors.length > 0 ? (
            <ul className="mt-2 list-disc pl-5">
              {otherErrors.map((detail) => (
                <li key={`${detail.field}:${detail.message}`}>
                  {detail.message}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      <Button
        type="submit"
        disabled={!selectedSlot || isPending}
        aria-busy={isPending}
      >
        Подтвердить бронирование
      </Button>
    </form>
  );
}
