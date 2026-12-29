// India has no DST: 09:00 IST is 03:30 UTC year-round.
export function rigDayWindow(now: number) {
  const offset = 210 * 60_000;
  const dayMs = 86_400_000;
  const start = Math.floor((now - offset) / dayMs) * dayMs + offset;
  return { day: new Date(start).toISOString().slice(0, 10), start: new Date(start), end: new Date(start + dayMs) };
}

export function rigUploadKey(day: string, city: string, ic: string) {
  return `${day}|${city}|${ic}`;
}

export function currentRigItems<T extends { dateFolder: string }>(day: string, items: T[]) {
  return items.filter(item => item.dateFolder === day);
}
