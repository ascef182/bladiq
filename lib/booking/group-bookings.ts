/** Próximas (a mais perto primeiro), passadas e canceladas (a mais recente primeiro). */
export function groupCustomerBookings<
  T extends { status: string; startAt: Date },
>(bookings: T[], now: Date) {
  const newestFirst = [...bookings].sort(
    (a, b) => b.startAt.getTime() - a.startAt.getTime(),
  );
  const active = newestFirst.filter((b) => b.status !== "CANCELLED");
  return {
    upcoming: active.filter((b) => b.startAt >= now).reverse(),
    past: active.filter((b) => b.startAt < now),
    cancelled: newestFirst.filter((b) => b.status === "CANCELLED"),
  };
}
