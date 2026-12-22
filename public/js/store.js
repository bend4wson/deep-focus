// Everything the player remembers, validated on the way in.
import { recipe } from './recipe.js';
import { CONDITIONS, newTrial } from './trial.js';

export const KEY = 'deep-focus:v1';

export const HOURS = Object.freeze([1, 2, 4, 6, 8, 0]); // 0 is open ended
export const BREAKS = Object.freeze([0, 50, 60, 90]);
const PULSES = ['on', 'off', 'blind'];

export const defaults = () => ({
  mode: 'focus',
  hours: 4,
  pulses: { focus: 'on', reading: 'off' },
  depth: recipe.pulseDepth,
  noise: false,
  noiseBelowDb: recipe.noiseBelowMusicDb,
  volume: 0.8,
  breakMinutes: recipe.breakEveryMinutes,
  openingId: null,
  blocked: [],
  trial: newTrial(),
});

const oneOf = (value, allowed, fallback) => (allowed.includes(value) ? value : fallback);
const within = (value, min, max, fallback) =>
  typeof value === 'number' && value >= min && value <= max ? value : fallback;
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

export function validate(raw) {
  const d = defaults();
  if (!isObject(raw)) return d;
  return {
    mode: oneOf(raw.mode, ['focus', 'reading'], d.mode),
    hours: oneOf(raw.hours, HOURS, d.hours),
    pulses: {
      focus: oneOf(raw.pulses?.focus, PULSES, d.pulses.focus),
      reading: oneOf(raw.pulses?.reading, PULSES, d.pulses.reading),
    },
    depth: within(raw.depth, recipe.pulseDepthMin, recipe.pulseDepthMax, d.depth),
    noise: typeof raw.noise === 'boolean' ? raw.noise : d.noise,
    noiseBelowDb: within(raw.noiseBelowDb, 6, 30, d.noiseBelowDb),
    volume: within(raw.volume, 0, 1, d.volume),
    breakMinutes: oneOf(raw.breakMinutes, BREAKS, d.breakMinutes),
    openingId: typeof raw.openingId === 'string' ? raw.openingId : null,
    blocked: Array.isArray(raw.blocked) ? raw.blocked.filter((id) => typeof id === 'string') : [],
    trial: validTrial(raw.trial),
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
