import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "@tanstack/react-router";
import { useState } from "react";
import { LOAD_ERROR_MESSAGE } from "@/api/errors";
import {
  getEventTypeOptions,
  getHostConfigOptions,
  listEventTypeSlotsOptions,
} from "@/api/generated/@tanstack/react-query.gen";
import type { GetEventTypeResponse } from "@/api/generated/types.gen";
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
}: {
  eventTypeId: string;
  timezone: string;
}) {
  const [windowDates] = useState(() => bookingWindowDates(timezone));
  const [selectedDate, setSelectedDate] = useState(() => windowDates[0] ?? "");
  const [selectedSlot, setSelectedSlot] = useState<string | null>(null);

  const slotsQuery = useQuery(
    listEventTypeSlotsOptions({
      path: { eventTypeId },
      query: { from: selectedDate, to: selectedDate },
    }),
  );

  const timezoneLabel = `Время указано в часовом поясе Хоста: ${timezone} (${formatUtcOffset(timezone)})`;

  function handleSelectDate(date: string) {
    setSelectedDate(date);
    setSelectedSlot(null);
  }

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
    </div>
  );
}

function BookingScheduler({ eventTypeId }: { eventTypeId: string }) {
  const {
    data: hostConfig,
    isPending,
    isError,
    isFetching,
    refetch,
  } = useQuery(getHostConfigOptions());

  if (isPending) {
    return (
      <div className="mt-10 text-center">
        <p role="status" className="text-muted-foreground">
          Загрузка...
        </p>
      </div>
    );
  }

  if (isError || !hostConfig) {
    return (
      <div className="mt-10 rounded-xl border border-destructive/30 bg-destructive/5 p-6 text-center">
        <LoadError onRetry={() => void refetch()} isRetrying={isFetching} />
      </div>
    );
  }

  return (
    <SlotPicker eventTypeId={eventTypeId} timezone={hostConfig.timezone} />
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

function BookingPageContent({
  eventType,
}: {
  eventType: GetEventTypeResponse;
}) {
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

      <BookingScheduler eventTypeId={eventType.id} />
    </section>
  );
}

export default BookingPage;
