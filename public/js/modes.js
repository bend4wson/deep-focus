// What each mode plays and how. The only place that knows how modes differ.
import { recipe } from './recipe.js';

/**
 * sets: track sets the mode may play. later: sets that wait until the session has settled.
 * opening: the set its fixed first track comes from, or null for a random start.
 * pace: how briskly the water moves.
 */
export const MODES = Object.freeze({
  focus: { sets: ['flow', 'quiet'], later: ['quiet'], opening: 'flow', pulses: 'on', quieterDb: 0, pace: 1 },
  // Pulses start off: at about 170 bpm the drums already are a fast, steady pulse.
  energy: { sets: ['energy'], later: [], opening: 'energy', pulses: 'off', quieterDb: 0, pace: 2 },
  reading: { sets: ['quiet'], later: [], opening: null, pulses: 'off', quieterDb: recipe.readingQuieterDb, pace: 1 },
});

export const SETS = Object.freeze([...new Set(Object.values(MODES).flatMap((m) => m.sets))]);

export const plays = (mode, track, focusSeconds = Infinity, rules = recipe) => {
  const { sets, later } = MODES[mode];
  return sets.includes(track.set) && (!later.includes(track.set) || focusSeconds >= rules.quietAfterSeconds);
};
