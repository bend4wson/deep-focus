// Pure: the record of past sessions, oldest first. An entry is
// { at, mode, focusMs, tasks, friends, note, public, edited }; `at`, when it began, names it.
import { MODES } from './modes.js';

export const MAX_ENTRIES = 1000;
export const MAX_NOTE = 140;
const SHOWN_FROM_MS = 60_000;

/** Adds to the session that began at `at`, or starts its entry. friends is the most seen focusing at once. */
export function credit(log, { at, mode, focusMs = 0, tasks = 0, friends = 0, public: shared = false }, now) {
  const old = log.find((e) => e.at === at) ?? { at, focusMs: 0, tasks: 0, friends: 0, note: '', public: shared };
  const entry = {
    ...old, mode,
    focusMs: old.focusMs + focusMs,
    tasks: Math.max(0, old.tasks + tasks),
    friends: Math.max(old.friends, friends),
    edited: now,
  };
  return [...log.filter((e) => e.at !== at), entry].sort((a, b) => a.at - b.at).slice(-MAX_ENTRIES);
}

export const tidyNote = (text) => text.trim().replace(/\s+/g, ' ').slice(0, MAX_NOTE);

export const edit = (log, at, changes, now) => log.map((e) => (e.at === at ? { ...e, ...changes, edited: now } : e));

/** Two devices' histories as one. For the same session the later change wins. */
export function merge(mine, theirs) {
  const all = new Map(theirs.map((e) => [e.at, e]));
  for (const e of mine) if (!(all.get(e.at)?.edited >= e.edited)) all.set(e.at, e);
  return [...all.values()].sort((a, b) => a.at - b.at).slice(-MAX_ENTRIES);
}

/** Keeps the entries that make sense, whoever wrote them. */
export function validActivity(list) {
  const number = (value, max) => (typeof value === 'number' && value >= 0 && value <= max ? value : 0);
  return (Array.isArray(list) ? list : [])
    .filter((e) => typeof e === 'object' && e !== null && Object.hasOwn(MODES, e.mode) && number(e.at, 1e13) > 0)
    .slice(-MAX_ENTRIES)
    .map((e) => ({
      at: e.at, mode: e.mode, focusMs: number(e.focusMs, 1e9), tasks: number(e.tasks, 1000), friends: number(e.friends, 1000),
      note: typeof e.note === 'string' ? e.note.slice(0, MAX_NOTE) : '', public: e.public === true, edited: number(e.edited, 1e14),
    }));
}

export const keyOf = ({ at }) => `s${at}`;
export const toServer = ({ at, note, ...entry }) => ({ ...entry, focusMs: Math.round(entry.focusMs), ...(note ? { note } : {}) });
export const fromServer = (tree) =>
  validActivity(Object.entries(tree ?? {}).map(([key, e]) => ({ ...e, at: Number(key.slice(1)) }))).sort((a, b) => a.at - b.at);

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
    total: since(0),
  };
}
