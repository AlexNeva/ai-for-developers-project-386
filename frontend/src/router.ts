import {
  createRootRoute,
  createRoute,
  createRouter,
  type RouterHistory,
} from "@tanstack/react-router";
import SiteLayout from "@/components/SiteLayout";
import BookingPage from "@/pages/BookingPage";
import HomePage from "@/pages/HomePage";

export function createAppRouter(history?: RouterHistory) {
  const rootRoute = createRootRoute({
    component: SiteLayout,
  });

  const indexRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/",
    component: HomePage,
  });

  const bookingRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/booking",
    component: BookingPage,
  });

  const routeTree = rootRoute.addChildren([indexRoute, bookingRoute]);

  return createRouter({
    routeTree,
    history,
  });
}
