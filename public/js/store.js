// Everything the player remembers, validated on the way in.
import { recipe } from './recipe.js';
import { MODES } from './modes.js';
import { CONDITIONS, newTrial } from './trial.js';
import { MAX_TASKS, MAX_TASK_LENGTH } from './tasks.js';
import { validActivity } from './activity.js';
import { ROOM } from './friends.js';
import { validUsername } from './account.js';

export const KEY = 'deep-focus:v1';
const SESSION_KEY = 'deep-focus:session';

export const HOURS = Object.freeze([1, 2, 4, 6, 8, 0]); // 0 is open ended
export const BREAKS = Object.freeze([0, 50, 60, 90]);
const PULSES = ['on', 'off', 'blind'];
const eachMode = (value) => Object.fromEntries(Object.keys(MODES).map((mode) => [mode, value(mode)]));

export const defaults = () => ({
  mode: 'focus',
  hours: 4,
  pulses: eachMode((mode) => MODES[mode].pulses),
  depth: recipe.pulseDepth,
  noise: false,
  noiseBelowDb: recipe.noiseBelowMusicDb,
  volume: 0.8,
  music: true,
  world: false,
  breakMinutes: recipe.breakEveryMinutes,
  openings: eachMode(() => null),
  blocked: [],
  favourites: [],
  onlyFavourites: false,
  trial: newTrial(),
  tasks: [],
  activity: [],
  source: 'own', // or 'spotify', for solo sessions
  playlist: null, // { uri, name }; null carries on with what is on in Spotify
  shareNew: true, // only matters once signed in
  username: null, // the one saved with the account; name is what a group sees
  invite: null, // { code, until }, the friend link in use
  company: 'solo',
  name: '',
  room: null,
  unleft: null, // a group we left while offline, until our entry there is gone
});

const oneOf = (value, allowed, fallback) => (allowed.includes(value) ? value : fallback);
const within = (value, min, max, fallback) =>
  typeof value === 'number' && value >= min && value <= max ? value : fallback;
const ids = (value) => (Array.isArray(value) ? value.filter((id) => typeof id === 'string') : []);
const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

function validTrial(t) {
  if (!isObject(t) || !Array.isArray(t.results) || !Array.isArray(t.bag)) return newTrial();
  return {
    pending: oneOf(t.pending, CONDITIONS, null),
    bag: t.bag.filter((c) => CONDITIONS.includes(c)),
    results: t.results.filter(
      (r) => isObject(r) && CONDITIONS.includes(r.condition) && CONDITIONS.includes(r.guess) &&
        within(r.focus, 1, 7, null) !== null && within(r.drifted, 0, 10_000, null) !== null,
    ),
    ended: t.ended === true,
  };
}

const validTasks = (list) =>
  (Array.isArray(list) ? list : [])
    .filter((t) => isObject(t) && typeof t.id === 'string' && typeof t.text === 'string' && t.text)
    .slice(0, MAX_TASKS)
    .map((t) => ({ id: t.id, text: t.text.slice(0, MAX_TASK_LENGTH), done: t.done === true }));

export function validate(raw) {
  const d = defaults();
  if (!isObject(raw)) return d;
  return {
    mode: oneOf(raw.mode, Object.keys(MODES), d.mode),
    hours: oneOf(raw.hours, HOURS, d.hours),
    pulses: eachMode((mode) => oneOf(raw.pulses?.[mode], PULSES, d.pulses[mode])),
    depth: within(raw.depth, recipe.pulseDepthMin, recipe.pulseDepthMax, d.depth),
    noise: typeof raw.noise === 'boolean' ? raw.noise : d.noise,
    noiseBelowDb: within(raw.noiseBelowDb, 6, 30, d.noiseBelowDb),
    volume: within(raw.volume, 0, 1, d.volume),
    music: raw.music !== false,
    world: raw.world === true,
    breakMinutes: oneOf(raw.breakMinutes, BREAKS, d.breakMinutes),
    openings: eachMode((mode) => {
      // Before there were several, the only opening was the focus one.
      const id = raw.openings?.[mode] ?? (mode === 'focus' ? raw.openingId : null);
      return typeof id === 'string' ? id : null;
    }),
    blocked: ids(raw.blocked),
    favourites: ids(raw.favourites),
    onlyFavourites: raw.onlyFavourites === true,
    trial: validTrial(raw.trial),
    tasks: validTasks(raw.tasks),
    activity: validActivity(raw.activity),
    source: oneOf(raw.source, ['own', 'spotify'], d.source),
    playlist: isObject(raw.playlist) && /^spotify:[\w:]+$/.test(raw.playlist.uri) ? { uri: raw.playlist.uri, name: String(raw.playlist.name).slice(0, 200) } : null,
    shareNew: raw.shareNew !== false,
    username: validUsername(raw.username) ? raw.username : null,
    invite: isObject(raw.invite) && ROOM.test(raw.invite.code) ? { code: raw.invite.code, until: within(raw.invite.until, 0, 1e14, 0) } : null,
    company: oneOf(raw.company, ['solo', 'group'], d.company),
    name: typeof raw.name === 'string' ? raw.name.slice(0, 24) : '',
    room: typeof raw.room === 'string' && ROOM.test(raw.room) ? raw.room : null,
    unleft: typeof raw.unleft === 'string' && ROOM.test(raw.unleft) ? raw.unleft : null,
  };
}

const RUNNING = ['playing', 'paused', 'on-break'];
const KEEP_MS = 12 * 3_600_000;

/** A session interrupted by a reload, or null. While another tab is still playing it, it is not ours to take. */
export function validSnapshot(raw, now) {
  const s = raw?.session;
  if (!isObject(s) || !RUNNING.includes(s.status) || !(now - raw.savedAt < KEEP_MS)) return null;
  if (s.status === 'playing' && !raw.closed && now - raw.savedAt < 8000) return null;
  const number = (value) => within(value, 0, 1e14, 0);
  const session = {
    status: s.status === 'on-break' ? 'on-break' : 'paused',
    plannedMs: s.plannedMs === null ? null : number(s.plannedMs), breakEveryMs: number(s.breakEveryMs),
    focusMs: number(s.focusMs), sinceBreakMs: number(s.sinceBreakMs), breaksTaken: number(s.breaksTaken), lastAt: now,
  };
  if (s.status === 'on-break') session.endsAt = number(s.endsAt);
  return {
    session,
    trackId: typeof raw.trackId === 'string' ? raw.trackId : null,
    position: number(raw.position),
    queue: { played: ids(raw.queue?.played), last: typeof raw.queue?.last === 'string' ? raw.queue.last : null },
    blind: isObject(raw.blind) && Object.hasOwn(MODES, raw.blind.mode) ? { mode: raw.blind.mode, depth: within(raw.blind.depth, 0, 1, recipe.pulseDepth) } : null,
    spotify: raw.spotify === true,
    startedAt: within(raw.startedAt, 1, now, now),
    shared: isObject(raw.shared) ? { start: number(raw.shared.start), seed: number(raw.shared.seed) } : null,
  };
}

/** getStorage is a function because merely touching localStorage can throw. */
export function createStore(getStorage = () => globalThis.localStorage) {
  return {
    load() {
      try {
        return validate(JSON.parse(getStorage().getItem(KEY)));
      } catch {
        return defaults();
      }
    },
    /** Nothing has ever been saved here, so this is someone's first visit. */
    isNew() {
      try {
        return getStorage().getItem(KEY) === null;
      } catch {
        return false; // storage is blocked: better not to greet them on every visit
      }
    },
    loadSession(now) {
      try {
        return validSnapshot(JSON.parse(getStorage().getItem(SESSION_KEY)), now);
      } catch {
        return null;
      }
    },
    /** null forgets it. */
    saveSession(snapshot) {
      try {
        if (snapshot) getStorage().setItem(SESSION_KEY, JSON.stringify(snapshot));
        else getStorage().removeItem(SESSION_KEY);
      } catch { /* a reload will start afresh */ }
    },
    save(data) {
      try {
        getStorage().setItem(KEY, JSON.stringify(data));
        return true;
      } catch {
        return false;
      }
    },
  };
}
