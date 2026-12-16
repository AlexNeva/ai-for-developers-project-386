import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, useParams } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import {
  type ErrorDetail,
  LOAD_ERROR_MESSAGE,
  readApiError,
  SLOT_CONFLICT_ERROR_MESSAGE,
  STORAGE_BUSY_ERROR_MESSAGE,
} from "@/api/errors";
import {
  createBookingMutation,
  getEventTypeOptions,
  getHostConfigOptions,
  listEventTypeSlotsOptions,
} from "@/api/generated/@tanstack/react-query.gen";
import type {
  CreateBookingResponse,
  GetEventTypeResponse,
} from "@/api/generated/types.gen";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  bookingWindowDates,
  formatHostDate,
  formatHostDateFromInstant,
  formatHostDayMonth,
  formatHostTime,
  formatHostWeekdayShort,
  formatUtcOffset,
  hostLocalDate,
} from "@/lib/datetime";
import { formatDuration } from "@/lib/format";

interface Slot {
  startAt: string;
  endAt: string;
}

function hostTimezoneLabel(timezone: string) {
  return `Время указано в часовом поясе Хоста: ${timezone} (${formatUtcOffset(timezone)})`;
}

function LoadError({
  onRetry,
  isRetrying,
}: {
  onRetry: () => void;
  isRetrying: boolean;
}) {
  return (
    <div role="alert" className="flex flex-col items-center gap-4">
      <p>{LOAD_ERROR_MESSAGE}</p>
      <Button
        type="button"
        variant="outline"
        disabled={isRetrying}
        onClick={onRetry}
      >
        Повторить
      </Button>
    </div>
  );
}

interface SubmitErrorState {
  message: string | null;
  details: ErrorDetail[];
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

function groupSlotsByHostDate(slots: Slot[], timeZone: string) {
  const groups = new Map<string, Slot[]>();

  for (const slot of slots) {
    const date = hostLocalDate(slot.startAt, timeZone);
    const existing = groups.get(date);
    if (existing) {
      existing.push(slot);
    } else {
      groups.set(date, [slot]);
    }
  }

  return Array.from(groups.entries())
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([date, groupSlots]) => ({
      date,
      slots: [...groupSlots].sort(
        (left, right) => Date.parse(left.startAt) - Date.parse(right.startAt),
      ),
    }));
}

function SlotPicker({
  eventTypeId,
  timezone,
  onBooked,
}: {
  eventTypeId: string;
  timezone: string;
  onBooked: (booking: CreateBookingResponse) => void;
}) {
  const [windowDates] = useState(() => bookingWindowDates(timezone));
  const [selectedDate, setSelectedDate] = useState(() => windowDates[0] ?? "");
  const [selectedSlot, setSelectedSlot] = useState<string | null>(null);
  const [guestName, setGuestName] = useState("");
  const [guestEmail, setGuestEmail] = useState("");
  const [guestNote, setGuestNote] = useState("");
  const [submitError, setSubmitError] = useState<SubmitErrorState | null>(null);

  const createBooking = useMutation(createBookingMutation());

  const slotsQuery = useQuery(
    listEventTypeSlotsOptions({
      path: { eventTypeId },
      query: { from: selectedDate, to: selectedDate },
    }),
  );

  const timezoneLabel = hostTimezoneLabel(timezone);

  function handleSelectDate(date: string) {
    setSelectedDate(date);
    setSelectedSlot(null);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedSlot || createBooking.isPending) {
      return;
    }

    setSubmitError(null);
    try {
      const booking = await createBooking.mutateAsync({
        body: {
          eventTypeId,
          startAt: selectedSlot,
          guestName,
          guestEmail,
          guestNote,
        },
      });
      onBooked(booking);
    } catch (error) {
      const info = readApiError(error);
      if (info.code === "SLOT_CONFLICT") {
        setSubmitError({ message: SLOT_CONFLICT_ERROR_MESSAGE, details: [] });
        setSelectedSlot(null);
        void slotsQuery.refetch();
        return;
      }
      if (info.code === "STORAGE_BUSY") {
        setSubmitError({ message: STORAGE_BUSY_ERROR_MESSAGE, details: [] });
        return;
      }
      if (info.code === "VALIDATION_ERROR") {
        setSubmitError({
          message: info.message ?? "Проверьте корректность полей запроса.",
          details: info.details,
        });
        return;
      }
      setSubmitError({ message: LOAD_ERROR_MESSAGE, details: [] });
    }
  }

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

  const groups = slotsQuery.data
    ? groupSlotsByHostDate(slotsQuery.data.slots, timezone)
    : [];

  return (
    <div className="mt-8">
      <p className="text-sm text-muted-foreground">{timezoneLabel}</p>

      <div className="mt-6">
        <h2 className="text-lg font-semibold">Выберите дату</h2>
        <fieldset className="mt-3 min-w-0 border-0 p-0">
          <legend className="sr-only">Дата</legend>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
            {windowDates.map((date) => {
              const isSelected = date === selectedDate;
              return (
                <Button
                  key={date}
                  type="button"
                  variant={isSelected ? "default" : "outline"}
                  aria-label={formatHostDate(date)}
                  aria-pressed={isSelected}
                  onClick={() => handleSelectDate(date)}
                  className="h-auto flex-col gap-0.5 py-2"
                >
                  <span className="text-xs opacity-70">
                    {formatHostWeekdayShort(date)}
                  </span>
                  <span className="text-sm font-medium">
                    {formatHostDayMonth(date)}
                  </span>
                </Button>
              );
            })}
          </div>
        </fieldset>
      </div>

      <div className="mt-8">
        <h2 className="text-xl font-semibold">
          {formatHostDate(selectedDate)}
        </h2>

        <div className="mt-4">
          {slotsQuery.isPending ? (
            <p role="status" className="text-muted-foreground">
              Загрузка...
            </p>
          ) : slotsQuery.isError || !slotsQuery.data ? (
            <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-6 text-center">
              <LoadError
                onRetry={() => void slotsQuery.refetch()}
                isRetrying={slotsQuery.isFetching}
              />
            </div>
          ) : groups.length === 0 ? (
            <p className="rounded-xl border bg-card p-6 text-center text-muted-foreground">
              На этот день свободных слотов нет. Выберите другую дату.
            </p>
          ) : (
            <div className="space-y-6">
              {groups.map((group) => (
                <div key={group.date}>
                  {group.date !== selectedDate ? (
                    <h3 className="mb-3 text-lg font-semibold">
                      {formatHostDate(group.date)}
                    </h3>
                  ) : null}
                  <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                    {group.slots.map((slot) => {
                      const isSelected = selectedSlot === slot.startAt;
                      return (
                        <li key={slot.startAt}>
                          <Button
                            type="button"
                            variant={isSelected ? "default" : "outline"}
                            aria-pressed={isSelected}
                            onClick={() => setSelectedSlot(slot.startAt)}
                            className="w-full"
                          >
                            {formatHostTime(slot.startAt, timezone)}
                          </Button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </div>
          )}

          {selectedSlot ? (
            <p role="status" className="mt-4 text-sm text-muted-foreground">
              Выбран слот: {formatHostDateFromInstant(selectedSlot, timezone)},{" "}
              {formatHostTime(selectedSlot, timezone)}
            </p>
          ) : null}
        </div>
      </div>

      <form
        noValidate
        onSubmit={handleSubmit}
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
            value={guestName}
            aria-invalid={guestNameErrors.length > 0}
            aria-describedby={
              guestNameErrors.length > 0 ? "guest-name-error" : undefined
            }
            onChange={(event) => setGuestName(event.target.value)}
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
            value={guestEmail}
            aria-invalid={guestEmailErrors.length > 0}
            aria-describedby={
              guestEmailErrors.length > 0 ? "guest-email-error" : undefined
            }
            onChange={(event) => setGuestEmail(event.target.value)}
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
            value={guestNote}
            aria-invalid={guestNoteErrors.length > 0}
            aria-describedby={
              guestNoteErrors.length > 0 ? "guest-note-error" : undefined
            }
            onChange={(event) => setGuestNote(event.target.value)}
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
          disabled={!selectedSlot || createBooking.isPending}
          aria-busy={createBooking.isPending}
        >
          Подтвердить запись
        </Button>
      </form>
    </div>
  );
}

function BookingConfirmation({
  eventType,
  booking,
  timezone,
}: {
  eventType: GetEventTypeResponse;
  booking: CreateBookingResponse;
  timezone: string;
}) {
  return (
    <section className="mx-auto w-full max-w-3xl px-4 py-12 sm:px-6">
      <div className="rounded-xl border bg-card p-6 text-center sm:p-8">
        <h1 className="text-3xl font-bold tracking-tight">Вы записаны!</h1>
        <dl className="mx-auto mt-6 grid max-w-md grid-cols-[auto_1fr] gap-x-4 gap-y-3 text-left">
          <dt className="text-muted-foreground">Тип события</dt>
          <dd>{eventType.title}</dd>
          <dt className="text-muted-foreground">Дата и время</dt>
          <dd>
            <span>{formatHostDateFromInstant(booking.startAt, timezone)}</span>
            {", "}
            <span>{formatHostTime(booking.startAt, timezone)}</span>
          </dd>
          <dt className="text-muted-foreground">Имя</dt>
          <dd>{booking.guestName}</dd>
          <dt className="text-muted-foreground">Email</dt>
          <dd>{booking.guestEmail}</dd>
          <dt className="text-muted-foreground">ID бронирования</dt>
          <dd>{booking.id}</dd>
        </dl>
        <p className="mt-6 text-sm text-muted-foreground">
          {hostTimezoneLabel(timezone)}
        </p>
      </div>
    </section>
  );
}

function BookingPageContent({
  eventType,
}: {
  eventType: GetEventTypeResponse;
}) {
  const [confirmedBooking, setConfirmedBooking] =
    useState<CreateBookingResponse | null>(null);
  const {
    data: hostConfig,
    isPending,
    isError,
    isFetching,
    refetch,
  } = useQuery(getHostConfigOptions());

  if (confirmedBooking && hostConfig) {
    return (
      <BookingConfirmation
        eventType={eventType}
        booking={confirmedBooking}
        timezone={hostConfig.timezone}
      />
    );
  }

  return (
    <section className="mx-auto w-full max-w-3xl px-4 py-12 sm:px-6">
      <div className="text-center">
        <h1 className="text-4xl font-bold tracking-tight">{eventType.title}</h1>
        {eventType.description ? (
          <p className="mt-4 text-lg text-muted-foreground">
            {eventType.description}
          </p>
        ) : null}
        <p className="mt-4 text-muted-foreground">
          Длительность: {formatDuration(eventType.durationMinutes)}
        </p>
      </div>

      {isPending ? (
        <div className="mt-10 text-center">
          <p role="status" className="text-muted-foreground">
            Загрузка...
          </p>
        </div>
      ) : isError || !hostConfig ? (
        <div className="mt-10 rounded-xl border border-destructive/30 bg-destructive/5 p-6 text-center">
          <LoadError onRetry={() => void refetch()} isRetrying={isFetching} />
        </div>
      ) : (
        <SlotPicker
          eventTypeId={eventType.id}
          timezone={hostConfig.timezone}
          onBooked={setConfirmedBooking}
        />
      )}
    </section>
  );
}

function BookingPage() {
  const params = useParams({ strict: false }) as { eventTypeId?: string };
  const eventTypeId = params.eventTypeId ?? "";

  const {
    data: eventType,
    isPending,
    isError,
    isFetching,
    refetch,
  } = useQuery({
    ...getEventTypeOptions({ path: { eventTypeId } }),
    enabled: eventTypeId.length > 0,
  });

  if (isPending) {
    return (
      <section className="mx-auto w-full max-w-3xl px-4 py-16 text-center sm:px-6">
        <p role="status" className="text-muted-foreground">
          Загрузка...
        </p>
      </section>
    );
  }

  if (isError || !eventType) {
    return (
      <section className="mx-auto w-full max-w-3xl px-4 py-16 text-center sm:px-6">
        <div className="flex flex-col items-center gap-4">
          <LoadError onRetry={() => void refetch()} isRetrying={isFetching} />
          <Link to="/" className={buttonVariants({ variant: "ghost" })}>
            На главную
          </Link>
        </div>
      </section>
    );
  }

  return <BookingPageContent eventType={eventType} />;
}

export default BookingPage;
