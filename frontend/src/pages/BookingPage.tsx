import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "@tanstack/react-router";
import { getEventTypeOptions } from "@/api/generated/@tanstack/react-query.gen";
import { Button, buttonVariants } from "@/components/ui/button";
import { formatDuration } from "@/lib/format";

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
        <div role="alert" className="flex flex-col items-center gap-4">
          <p>Не удалось загрузить данные. Попробуйте ещё раз.</p>
          <Button
            type="button"
            variant="outline"
            disabled={isFetching}
            onClick={() => void refetch()}
          >
            Повторить
          </Button>
          <Link to="/" className={buttonVariants({ variant: "ghost" })}>
            На главную
          </Link>
        </div>
      </section>
    );
  }

  return (
    <section className="mx-auto w-full max-w-3xl px-4 py-16 text-center sm:px-6 sm:py-24">
      <h1 className="text-4xl font-bold tracking-tight">{eventType.title}</h1>
      {eventType.description ? (
        <p className="mt-4 text-lg text-muted-foreground">
          {eventType.description}
        </p>
      ) : null}
      <p className="mt-4 text-muted-foreground">
        Длительность: {formatDuration(eventType.durationMinutes)}
      </p>
      <p className="mt-6 text-muted-foreground">
        Выбор свободного слота появится в следующем обновлении.
      </p>
      <Link
        to="/"
        className={buttonVariants({ variant: "outline", className: "mt-8" })}
      >
        На главную
      </Link>
    </section>
  );
}

export default BookingPage;
