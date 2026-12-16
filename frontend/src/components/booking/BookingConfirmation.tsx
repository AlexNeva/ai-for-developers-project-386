import type {
  CreateBookingResponse,
  GetEventTypeResponse,
} from "@/api/generated/types.gen";
import {
  formatHostDateFromInstant,
  formatHostTime,
  hostTimezoneLabel,
} from "@/lib/datetime";

export function BookingConfirmation({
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
          {hostTimezoneLabel(timezone, booking.startAt)}
        </p>
      </div>
    </section>
  );
}
