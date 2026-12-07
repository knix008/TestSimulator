// The first day of the week, as the person chose it (Settings → Calendar). Every calendar on screen and in an
// export lays its days out from this day: the work calendar, and the planner's week, month and year.

/** Day keys in Date#getUTCDay order (0 = Sunday). */
export const WEEK_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

/** The days offered as the first day of the week. */
export const WEEK_START_DAYS = ['mon', 'sun', 'sat'];

export const DEFAULT_WEEK_START = 'mon';

/** A stored value made valid: one of the seven day keys, else Monday. */
export function weekStartKey(value) {
  return WEEK_KEYS.includes(value) ? value : DEFAULT_WEEK_START;
}

/** The first day as a getUTCDay number (0 = Sunday … 6 = Saturday). */
export function weekStartIndex(value) {
  return WEEK_KEYS.indexOf(weekStartKey(value));
}

/** The seven day keys in display order, from the chosen first day. */
export function weekOrder(value) {
  const first = weekStartIndex(value);
  return Array.from({ length: 7 }, (_, i) => WEEK_KEYS[(first + i) % 7]);
}

/** The start (UTC midnight) of the week that holds `ms`. */
export function weekStartOf(ms, value, day = 86_400_000) {
  const offset = (new Date(ms).getUTCDay() - weekStartIndex(value) + 7) % 7;
  return ms - offset * day;
}
