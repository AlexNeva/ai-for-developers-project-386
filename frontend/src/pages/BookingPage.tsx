import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "@tanstack/react-router";
import { useState } from "react";
import {
  getEventTypeOptions,
  getHostConfigOptions,
} from "@/api/generated/@tanstack/react-query.gen";
import type {
  CreateBookingResponse,
  GetEventTypeResponse,
} from "@/api/generated/types.gen";
import { BookingConfirmation } from "@/components/booking/BookingConfirmation";
import { SlotPicker } from "@/components/booking/SlotPicker";
import { LoadError } from "@/components/LoadError";
import { buttonVariants } from "@/components/ui/button";
import { formatDuration } from "@/lib/format";

function BookingPageContent({
  eventType,
}: {
  eventType: GetEventTypeResponse;
}) {
  const [confirmedBooking, setConfirmedBooking] =
    useState<CreateBookingResponse | null>(null);
  const {
    data: hostConfig,
    error,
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
          <LoadError
            error={error}
            onRetry={() => void refetch()}
            isRetrying={isFetching}
          />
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
    error,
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
          <LoadError
            error={error}
            onRetry={() => void refetch()}
            isRetrying={isFetching}
          />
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
