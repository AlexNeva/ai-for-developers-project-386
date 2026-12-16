import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  CalendarCheck,
  CalendarClock,
  Clock,
  MousePointerClick,
} from "lucide-react";
import { listEventTypesOptions } from "@/api/generated/@tanstack/react-query.gen";
import { LoadError } from "@/components/LoadError";
import { buttonVariants } from "@/components/ui/button";
import { formatDuration } from "@/lib/format";

const steps = [
  {
    icon: CalendarClock,
    title: "Хост публикует слоты",
    text: "Хост создаёт типы событий, а свободные слоты рассчитываются по рабочим часам.",
  },
  {
    icon: MousePointerClick,
    title: "Гость выбирает слот",
    text: "Гость занимает свободный слот.",
  },
  {
    icon: CalendarCheck,
    title: "Бронирование готово",
    text: "Остаётся только созвониться в выбранное время.",
  },
];

function HomePage() {
  const { data, isPending, isError, isFetching, error, refetch } = useQuery(
    listEventTypesOptions(),
  );
  const eventTypes = data?.items ?? [];

  return (
    <>
      <section className="mx-auto w-full max-w-3xl px-4 pt-16 pb-12 text-center sm:px-6 sm:pt-24">
        <h1 className="text-4xl font-bold tracking-tight sm:text-5xl">
          Забронировать слот — в пару кликов
        </h1>
        <p className="mt-6 text-lg text-muted-foreground">
          Хост публикует свободные слоты, гость выбирает удобный слот — и
          бронирование готово. Никакой переписки ради уточнения времени.
        </p>
        <a
          href="#event-types"
          className={buttonVariants({ size: "lg", className: "mt-8" })}
        >
          Выбрать тип события
        </a>
      </section>

      <section
        id="event-types"
        className="mx-auto w-full max-w-4xl px-4 py-8 sm:px-6"
      >
        <h2 className="text-center text-3xl font-semibold tracking-tight">
          Выберите тип события
        </h2>

        <div className="mt-8">
          {isPending ? (
            <p role="status" className="text-center text-muted-foreground">
              Загрузка...
            </p>
          ) : isError ? (
            <LoadError
              error={error}
              onRetry={() => void refetch()}
              isRetrying={isFetching}
              className="rounded-xl border border-destructive/30 bg-destructive/5 p-6 text-center"
            />
          ) : eventTypes.length === 0 ? (
            <p className="text-center text-muted-foreground">
              Пока нет доступных типов событий.
            </p>
          ) : (
            <ul className="grid gap-4 sm:grid-cols-2">
              {eventTypes.map((eventType) => (
                <li key={eventType.id}>
                  <Link
                    to="/book/$eventTypeId"
                    params={{ eventTypeId: eventType.id }}
                    className="flex h-full flex-col rounded-xl border bg-card p-6 text-left text-card-foreground transition-colors hover:bg-muted/50"
                  >
                    <h3 className="text-lg font-semibold">{eventType.title}</h3>
                    {eventType.description ? (
                      <p className="mt-2 flex-1 text-muted-foreground">
                        {eventType.description}
                      </p>
                    ) : (
                      <div className="flex-1" />
                    )}
                    <span className="mt-4 inline-flex items-center gap-2 text-sm text-muted-foreground">
                      <Clock aria-hidden="true" className="size-4" />
                      {formatDuration(eventType.durationMinutes)}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <section className="mx-auto w-full max-w-6xl px-4 py-12 sm:px-6">
        <h2 className="text-center text-3xl font-semibold tracking-tight">
          Как это работает
        </h2>
        <ol className="mt-8 grid gap-6 md:grid-cols-3">
          {steps.map((step) => {
            const Icon = step.icon;
            return (
              <li
                key={step.title}
                className="rounded-xl border bg-card p-6 text-card-foreground"
              >
                <Icon aria-hidden="true" className="size-8" />
                <h3 className="mt-4 text-lg font-semibold">{step.title}</h3>
                <p className="mt-2 text-muted-foreground">{step.text}</p>
              </li>
            );
          })}
        </ol>
      </section>
    </>
  );
}

export default HomePage;
