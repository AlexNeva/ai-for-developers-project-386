import { Link } from "@tanstack/react-router";
import { buttonVariants } from "@/components/ui/button";

function BookingPage() {
  return (
    <section className="mx-auto w-full max-w-3xl px-4 py-16 text-center sm:px-6 sm:py-24">
      <h1 className="text-4xl font-bold tracking-tight">Бронирование звонка</h1>
      <p className="mt-6 text-lg text-muted-foreground">
        Скоро здесь появится выбор свободного слота.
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
