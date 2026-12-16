import { useMutation, useQuery } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import {
  createBookingMutation,
  listEventTypeSlotsOptions,
} from "@/api/generated/@tanstack/react-query.gen";
import type {
  CreateBookingResponse,
  ListEventTypeSlotsResponse,
} from "@/api/generated/types.gen";
import { mapApiError } from "@/api/queries";
import { LoadError } from "@/components/LoadError";
import { Button } from "@/components/ui/button";
import {
  bookingWindowDates,
  formatHostDate,
  formatHostDateFromInstant,
  formatHostDayMonth,
  formatHostTime,
  formatHostWeekdayShort,
  hostLocalDate,
  hostLocalDateInstant,
  hostTimezoneLabel,
} from "@/lib/datetime";
import {
  GuestBookingForm,
  type GuestFormValues,
  type SubmitErrorState,
} from "./GuestBookingForm";

type Slot = ListEventTypeSlotsResponse["slots"][number];

export function groupSlotsByHostDate(slots: Slot[], timeZone: string) {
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

  // The API returns slots sorted by startAt ascending, so group insertion
  // order already follows host-local date and preserves order within a day.
  return Array.from(groups.entries()).map(([date, groupSlots]) => ({
    date,
    slots: groupSlots,
  }));
}

export function SlotPicker({
  eventTypeId,
  timezone,
  onBooked,
}: {
  eventTypeId: string;
  timezone: string;
  onBooked: (booking: CreateBookingResponse) => void;
}) {
  // The server validates the authoritative 14-day booking window; this list
  // mirrors it for the date selector using the Host timezone from the API.
  const [windowDates] = useState(() => bookingWindowDates(timezone));
  const [selectedDate, setSelectedDate] = useState(() => windowDates[0] ?? "");
  const [selectedSlot, setSelectedSlot] = useState<string | null>(null);
  const [guest, setGuest] = useState<GuestFormValues>({
    guestName: "",
    guestEmail: "",
    guestNote: "",
  });
  const [submitError, setSubmitError] = useState<SubmitErrorState | null>(null);

  const createBooking = useMutation(createBookingMutation());

  const slotsQuery = useQuery({
    ...listEventTypeSlotsOptions({
      path: { eventTypeId },
      query: { from: selectedDate, to: selectedDate },
    }),
    refetchOnWindowFocus: "always",
  });

  const displayedInstant =
    slotsQuery.data?.slots[0]?.startAt ??
    hostLocalDateInstant(selectedDate, timezone);
  const timezoneLabel = hostTimezoneLabel(timezone, displayedInstant);

  function handleSelectDate(date: string) {
    setSelectedDate(date);
    setSelectedSlot(null);
  }

  function handleGuestChange(field: keyof GuestFormValues, value: string) {
    setGuest((current) => ({ ...current, [field]: value }));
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
          guestName: guest.guestName,
          guestEmail: guest.guestEmail,
          guestNote: guest.guestNote,
        },
      });
      onBooked(booking);
    } catch (error) {
      const mapped = mapApiError(error);
      setSubmitError({ message: mapped.message, details: mapped.details });
      if (mapped.code === "SLOT_CONFLICT") {
        setSelectedSlot(null);
        void slotsQuery.refetch();
      }
    }
  }

  const groups = slotsQuery.data
    ? groupSlotsByHostDate(slotsQuery.data.slots, timezone)
    : [];

  const selectedDateHeading = (
    <h2 className="mb-3 text-xl font-semibold">
      {formatHostDate(selectedDate)}
    </h2>
  );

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
        {slotsQuery.isPending ? (
          <>
            {selectedDateHeading}
            <p role="status" className="text-muted-foreground">
              Загрузка...
            </p>
          </>
        ) : slotsQuery.isError || !slotsQuery.data ? (
          <>
            {selectedDateHeading}
            <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-6 text-center">
              <LoadError
                error={slotsQuery.error}
                onRetry={() => void slotsQuery.refetch()}
                isRetrying={slotsQuery.isFetching}
              />
            </div>
          </>
        ) : groups.length === 0 ? (
          <>
            {selectedDateHeading}
            <p className="rounded-xl border bg-card p-6 text-center text-muted-foreground">
              На этот день свободных слотов нет. Выберите другую дату.
            </p>
          </>
        ) : (
          <div className="space-y-6">
            {groups.map((group) => (
              <section key={group.date}>
                <h3 className="mb-3 text-lg font-semibold">
                  {formatHostDate(group.date)}
                </h3>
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
              </section>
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

      <GuestBookingForm
        values={guest}
        onChange={handleGuestChange}
        selectedSlot={selectedSlot}
        isPending={createBooking.isPending}
        submitError={submitError}
        onSubmit={handleSubmit}
      />
    </div>
  );
}
