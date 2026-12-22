// Pure: what a shared session plays and when. Everyone works it out from the same few numbers, so no server is involved.
import { recipe } from './recipe.js';
import { emptyQueue, pickNext } from './queue.js';

const MINUTE = 60_000;

/** The same seed gives the same numbers in every browser. */
export function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Where a session { start, end, breakMinutes } stands: waiting, focus, break or over, and until when. */
export function phaseAt({ start, end, breakMinutes }, now, rules = recipe) {
  if (now < start) return { phase: 'waiting', until: start };
  if (now >= end) return { phase: 'over', until: end };
  let from = start;
  for (let taken = 1; breakMinutes; taken++) {
    const pause = from + breakMinutes * MINUTE;
    // No break when the session is about to end anyway.
    if (end - pause <= 20 * MINUTE) break;
    if (now < pause) return { phase: 'focus', until: pause };
    from = pause + (taken % rules.longBreakEvery === 0 ? rules.longBreakMinutes : rules.shortBreakMinutes) * MINUTE;
    if (now < from) return { phase: 'break', until: from };
  }
  return { phase: 'focus', until: end };
}

/** Every track of the session with the moment it starts. It runs on silently through breaks. */
export function playlist({ start, end, mode, seed }, tracks, rules = recipe) {
  const rng = seeded(seed);
  const library = [...tracks].sort((a, b) => (a.id < b.id ? -1 : 1));
  const items = [];
  let queue = emptyQueue;
  for (let at = start; at < end; ) {
    const picked = pickNext(queue, library, { mode, focusSeconds: (at - start) / 1000 }, rng, rules);
    if (!picked.track) break;
    queue = picked.queue;
    items.push({ ...picked.track, startsAt: at });
    at += Math.max(30, picked.track.seconds - rules.crossfadeSeconds) * 1000;
  }
  return items;
}

export const indexAt = (items, now) => Math.max(0, items.findLastIndex((item) => item.startsAt <= now));
