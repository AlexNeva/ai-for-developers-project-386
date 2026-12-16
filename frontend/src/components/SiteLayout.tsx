import { Link, Outlet } from "@tanstack/react-router";
import { buttonVariants } from "@/components/ui/button";

function SiteLayout() {
  return (
    <div className="flex min-h-svh flex-col bg-background text-foreground">
      <header className="border-b">
        <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <Link to="/" className="text-lg font-semibold tracking-tight">
            callMe
          </Link>
          <nav className="flex items-center gap-1">
            <Link to="/" className={buttonVariants({ variant: "ghost" })}>
              Типы событий
            </Link>
            <Link to="/host" className={buttonVariants({ variant: "ghost" })}>
              Хост
            </Link>
          </nav>
        </div>
      </header>

      <main className="flex-1">
        <Outlet />
      </main>

      <footer className="border-t">
        <div className="mx-auto w-full max-w-6xl px-4 py-6 text-sm text-muted-foreground sm:px-6">
          callMe
        </div>
      </footer>
    </div>
  );
}

export default SiteLayout;
