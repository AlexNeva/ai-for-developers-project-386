import { Link } from "@tanstack/react-router";
import { CalendarCheck, CalendarClock, MousePointerClick } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";

const steps = [
  {
    icon: CalendarClock,
    title: "Хост публикует слоты",
    text: "Хост указывает время, когда готов принять звонок.",
  },
  {
    icon: MousePointerClick,
    title: "Гость выбирает время",
    text: "Гость занимает свободный слот.",
  },
  {
    icon: CalendarCheck,
    title: "Бронирование готово",
    text: "Остаётся только созвониться в выбранное время.",
  },
];

function HomePage() {
  return (
    <>
      <section className="mx-auto w-full max-w-3xl px-4 pt-16 pb-12 text-center sm:px-6 sm:pt-24">
        <h1 className="text-4xl font-bold tracking-tight sm:text-5xl">
          Записаться на звонок — в пару кликов
        </h1>
        <p className="mt-6 text-lg text-muted-foreground">
          Хост публикует свободные слоты, гость выбирает удобное время — и
          бронирование готово. Никакой переписки ради уточнения времени.
        </p>
        <Link
          to="/booking"
          className={buttonVariants({ size: "lg", className: "mt-8" })}
        >
          Записаться на звонок
        </Link>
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

      <section className="mx-auto w-full max-w-3xl px-4 py-16 text-center sm:px-6">
        <h2 className="text-3xl font-semibold tracking-tight">
          Выберите удобное время
        </h2>
        <p className="mt-4 text-muted-foreground">
          Свободный слот хоста ждёт — бронирование займёт минуту.
        </p>
        <Link
          to="/booking"
          className={buttonVariants({ size: "lg", className: "mt-8" })}
        >
          Записаться на звонок
        </Link>
      </section>
    </>
  );
}

export default HomePage;
