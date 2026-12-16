import type { ListUpcomingBookingsResponse } from "@/api/generated/types.gen";
import { LoadError } from "@/components/LoadError";
import {
  formatHostDateFromInstant,
  formatHostTime,
  hostTimezoneLabel,
} from "@/lib/datetime";

type Booking = ListUpcomingBookingsResponse["items"][number];

export function HostBookingsList({
  timezone,
  bookings,
  eventTypeTitles,
  dataError,
  isPending,
  isFetching,
  isUnauthorized,
  onRetry,
}: {
  timezone: string | undefined;
  bookings: Booking[];
  eventTypeTitles: Map<string, string>;
  dataError: unknown;
  isPending: boolean;
  isFetching: boolean;
  isUnauthorized: boolean;
  onRetry: () => void;
}) {
  return (
    <section className="space-y-4 rounded-xl border bg-card p-6">
      <h2 className="text-xl font-semibold">Предстоящие бронирования</h2>

      {!isUnauthorized && timezone ? (
        <p className="text-sm text-muted-foreground">
          {hostTimezoneLabel(timezone, bookings[0]?.startAt)}
        </p>
      ) : null}

      {isUnauthorized ? null : isPending ? (
        <p role="status" className="text-muted-foreground">
          Загрузка...
        </p>
      ) : dataError || !timezone ? (
        <LoadError
          error={dataError}
          onRetry={onRetry}
          isRetrying={isFetching}
          className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-center"
        />
      ) : bookings.length === 0 ? (
        <p className="text-center text-muted-foreground">
          Предстоящих бронирований нет.
        </p>
      ) : (
        <ul className="space-y-3">
          {bookings.map((booking) => (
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
                    {formatHostDateFromInstant(booking.startAt, timezone)},{" "}
                    {formatHostTime(booking.startAt, timezone)}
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
  );
}
