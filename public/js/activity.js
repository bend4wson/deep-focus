// Pure: the record of past sessions, oldest first. An entry is { at, mode, focusMs, tasks, friends }.
export const MAX_ENTRIES = 1000;
const SHOWN_FROM_MS = 60_000;

/** Adds to the session that began at `at`, or starts its entry. friends is the most seen focusing at once. */
export function credit(log, { at, mode, focusMs = 0, tasks = 0, friends = 0 }) {
  const old = log.find((e) => e.at === at) ?? { at, focusMs: 0, tasks: 0, friends: 0 };
  const entry = {
    at, mode,
    focusMs: old.focusMs + focusMs,
    tasks: Math.max(0, old.tasks + tasks),
    friends: Math.max(old.friends, friends),
  };
  return [...log.filter((e) => e.at !== at), entry].slice(-MAX_ENTRIES);
}

/** Midnight at the start of the day `days` before now, in local time. */
export function dayStart(now, days = 0) {
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - days).getTime();
}

/** Sessions of a minute or more, newest first, with the time focused today and in the last seven days. */
export function summary(log, now) {
  const since = (from) => log.reduce((sum, e) => sum + (e.at >= from ? e.focusMs : 0), 0);
  return {
    entries: log.filter((e) => e.focusMs >= SHOWN_FROM_MS).reverse(),
    today: since(dayStart(now)),
    week: since(dayStart(now, 6)),
  };
}
