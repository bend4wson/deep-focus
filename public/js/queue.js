// Pure track picker. A queue is { played: id[] (oldest first), last: id|null }.
import { recipe } from './recipe.js';
import { MODES, plays } from './modes.js';

export const emptyQueue = Object.freeze({ played: [], last: null });

export function pickNext(queue, tracks, options, rng, rules = recipe) {
  const { mode, focusSeconds = 0, openingId = null, isFirst = false, blocked = [], favourites = [], onlyFavourites = false } = options;

  // Asking for favourites means all of them, whatever the mode.
  const loved = onlyFavourites ? tracks.filter((t) => favourites.includes(t.id)) : [];
  const wanted = loved.length ? loved : tracks.filter((t) => plays(mode, t, focusSeconds, rules));
  const base = wanted.length ? wanted : tracks;
  const unblocked = base.filter((t) => !blocked.includes(t.id));
  const pool = unblocked.length ? unblocked : base;
  if (!pool.length) return { track: null, queue };

  if (isFirst && MODES[mode].opening) {
    const opening = pool.find((t) => t.id === openingId);
    if (opening) return take(queue.played, opening);
  }

  let played = queue.played;
  let fresh = pool.filter((t) => !played.includes(t.id));
  if (!fresh.length) {
    // Free only the half heard longest ago, so nothing comes straight back.
    const heard = played.filter((id) => pool.some((t) => t.id === id));
    const freed = heard.slice(0, Math.ceil(heard.length / 2));
    played = played.filter((id) => !freed.includes(id));
    fresh = pool.filter((t) => freed.includes(t.id));
  }
  const notLast = fresh.filter((t) => t.id !== queue.last);
  // A lone fresh track that just played: repeat something older rather than it.
  const candidates = notLast.length ? notLast : pool.length > 1 ? pool.filter((t) => t.id !== queue.last) : pool;

  const previous = tracks.find((t) => t.id === queue.last);
  const otherArtist = candidates.filter((t) => t.artist !== previous?.artist);
  const choices = otherArtist.length ? otherArtist : candidates;

  const weights = choices.map((t) => {
    const step = previous ? 1 / (1 + ((t.bpm - previous.bpm) / rules.bpmStepScale) ** 2) : 1;
    return favourites.includes(t.id) ? step * rules.favouriteWeight : step;
  });
  let roll = rng() * weights.reduce((a, b) => a + b, 0);
  const index = weights.findIndex((w) => (roll -= w) < 0);
  return take(played, choices[index < 0 ? choices.length - 1 : index]);
}

/** Puts a track next whatever the mode; picking goes on from it afterwards. */
export const putNext = (queue, track) => take(queue.played, track).queue;

function take(played, track) {
  return { track, queue: { played: [...played.filter((id) => id !== track.id), track.id], last: track.id } };
}
