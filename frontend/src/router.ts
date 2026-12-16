import {
  createRootRoute,
  createRoute,
  createRouter,
  type RouterHistory,
  redirect,
} from "@tanstack/react-router";
import SiteLayout from "@/components/SiteLayout";
import BookingPage from "@/pages/BookingPage";
import HomePage from "@/pages/HomePage";
import HostPage from "@/pages/HostPage";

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
    path: "/book/$eventTypeId",
    component: BookingPage,
  });

  const hostRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/host",
    component: HostPage,
  });

  const legacyBookingRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/booking",
    beforeLoad: () => {
      throw redirect({ to: "/" });
    },
  });

  const routeTree = rootRoute.addChildren([
    indexRoute,
    bookingRoute,
    hostRoute,
    legacyBookingRoute,
  ]);

  return createRouter({
    routeTree,
    history,
  });
}
