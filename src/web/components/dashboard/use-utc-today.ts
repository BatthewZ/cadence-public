import { useSyncExternalStore } from "react";

import { type CalendarDay, utcToday } from "@/shared/lib/calendar-day";

const CHECK_EVERY_MS = 60_000;

function subscribe(onChange: () => void) {
  // Not a timeout until midnight: timers stop while a laptop sleeps, so it would fire hours late.
  const timer = setInterval(onChange, CHECK_EVERY_MS);
  return () => clearInterval(timer);
}

const today = () => utcToday();

export function useUtcToday(): CalendarDay {
  return useSyncExternalStore(subscribe, today);
}
