// The track list is data from outside: keep only what is safe to play.
import { SETS } from './modes.js';

export const AUDIO_HOST = 'https://bend4wson.github.io'; // the only origin besides our own; matches the CSP

/** base is the page URL. Files may be relative to it or absolute on the audio host. */
export function validTracks(list, base) {
  const own = new URL(base).origin;
  const playable = (file) => {
    if (typeof file !== 'string' || !file) return false;
    try {
      const { origin } = new URL(file, base);
      return origin === own || origin === AUDIO_HOST;
    } catch {
      return false;
    }
  };
  return (Array.isArray(list) ? list : []).filter(
    (t) => t && typeof t.id === 'string' && typeof t.title === 'string' && typeof t.artist === 'string' &&
      SETS.includes(t.set) && t.bpm > 0 && playable(t.file),
  );
}

/** [[artist, tracks]] with artists and titles in alphabetical order. */
export function byArtist(tracks) {
  const groups = new Map(); // Map.groupBy is missing before Safari 17.4
  for (const t of tracks) groups.set(t.artist, [...(groups.get(t.artist) ?? []), t]);
  return [...groups]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([artist, own]) => [artist, own.toSorted((a, b) => a.title.localeCompare(b.title))]);
}
