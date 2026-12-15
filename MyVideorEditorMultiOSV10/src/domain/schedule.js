// When a scheduled recording starts: once, every day, or on chosen days of the week.
export const REPEATS = ['once', 'daily', 'weekly'];

/** The next start after `now`: `at` is "HH:MM", `days` the days of the week (0 = Sunday) of a weekly one. */
export function nextStart({ at, repeat = 'once', days = [] }, now = new Date()) {
  const [h, m] = String(at).split(':').map(Number);
  if (!Number.isInteger(h) || !Number.isInteger(m)) return null;
  const wanted = repeat === 'weekly' && days.length ? days : [0, 1, 2, 3, 4, 5, 6];
  for (let ahead = 0; ahead <= 7; ahead += 1) {
    // Day by day on the calendar, so a change of the clock does not move the time of day.
    const when = new Date(now.getFullYear(), now.getMonth(), now.getDate() + ahead, h, m, 0, 0);
    if (when > now && wanted.includes(when.getDay())) return when;
  }
  return null;
}
