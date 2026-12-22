import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { createSpotifyLink, createSpotifyPlayer, spotifyReturn } from '../public/js/spotify.js';
import { createSessionReducer, idle } from '../public/js/session.js';

const settle = () => new Promise((r) => setImmediate(r));
const song = (over) => ({ is_playing: true, progress_ms: 0, item: { uri: 'spotify:track:1', name: 'One', duration_ms: 200_000, artists: [{ name: 'A' }], album: { images: [] } }, ...over });

function setup(t, answer) {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: 1e12 });
  globalThis.matchMedia = () => ({ matches: false });
  const seen = { calls: [], tracks: [], progress: [], stops: [] };
  const link = { async call(method, path, body) { seen.calls.push(`${method} ${path}`); return answer(method, path, body); } };
  const player = createSpotifyPlayer({
    link, playlist: () => 'spotify:playlist:x',
    onTrack: (track) => seen.tracks.push(track.title), onProgress: (asleep) => seen.progress.push(asleep), onInterrupted: (text) => seen.stops.push(text),
  });
  const pass = async (seconds) => { for (let i = 0; i < seconds; i++) { t.mock.timers.tick(1000); await settle(); } };
  return { player, seen, pass };
}

test('plays, reports the track and counts time without asking Spotify every second', async (t) => {
  const { player, seen, pass } = setup(t, (m, path) => (path === 'me/player' ? song() : null));
  player.start(); await settle();
  await pass(32);
  assert.deepEqual(seen.tracks, ['One']);
  assert.ok(seen.progress.length >= 28);
  assert.ok(seen.calls.filter((c) => c === 'GET me/player').length <= 3);
});

test('pausing in the Spotify app pauses the session', async (t) => {
  let on = true;
  const { player, seen, pass } = setup(t, (m, path) => (path === 'me/player' ? song({ is_playing: on }) : null));
  player.start(); await settle();
  await pass(5); on = false; await pass(16);
  assert.deepEqual(seen.stops, ['']);
});

test('with no Spotify open it says what to do, and wakes an idle device when there is one', async (t) => {
  const missing = Object.assign(new Error(), { status: 404 });
  const none = setup(t, (m, path) => { if (path === 'me/player/play') throw missing; return { devices: [] }; });
  none.player.start(); await settle(); await settle();
  assert.match(none.seen.stops[0], /^Open Spotify/);
  t.mock.timers.reset();
  const some = setup(t, (m, path) => { if (path === 'me/player/play') throw missing; return { devices: [{ id: 'mac', type: 'Computer' }] }; });
  some.player.start(); await settle(); await settle();
  assert.ok(some.seen.calls.includes('PUT me/player/play?device_id=mac'));
  assert.equal(some.seen.stops.length, 0);
});

test('time on a locked phone counts if Spotify played on, even when the connection wakes late', async (t) => {
  let offline = false;
  const { player, seen, pass } = setup(t, (m, path) => { if (offline) throw new Error('offline'); return path === 'me/player' ? song() : null; });
  player.start(); await settle(); await pass(3);
  t.mock.timers.setTime(1e12 + 40 * 60_000); offline = true;
  const before = seen.progress.length;
  await pass(2);
  assert.equal(seen.progress.length, before);
  offline = false; await pass(5);
  assert.equal(seen.progress[before], true);
});

test('heard time is counted, up to the planned end', () => {
  const reduce = createSessionReducer();
  const start = (plannedMs) => reduce(idle, { type: 'start', at: 0, plannedMs, breakEveryMs: 0 });
  const HOUR = 3_600_000;
  assert.equal(reduce(start(4 * HOUR), { type: 'tick', at: HOUR }).focusMs, 0);
  assert.equal(reduce(start(4 * HOUR), { type: 'tick', at: HOUR, heard: true }).focusMs, HOUR);
  assert.equal(reduce(start(HOUR), { type: 'tick', at: 3 * HOUR, heard: true }).focusMs, HOUR);
  assert.equal(reduce(start(null), { type: 'tick', at: 20 * HOUR, heard: true }).focusMs, 4 * HOUR);
});

test('only an answer to our own request connects an account', async () => {
  const kept = new Map();
  const link = createSpotifyLink({ client: 'c', storage: { get: (k) => kept.get(k) ?? null, set: (k, v) => (v === null ? kept.delete(k) : kept.set(k, v)) } });
  const state = new URL(await link.address('https://x/')).searchParams.get('state');
  await assert.rejects(link.finish({ state: 'forged', code: 'c' }, 'https://x/'));
  await assert.rejects(link.finish({ state, code: 'c' }, 'https://x/')); // used up by the forged one
  assert.equal(link.connected(), false);
  assert.equal(spotifyReturn('?x=1'), null);
  assert.deepEqual(spotifyReturn('?code=a&state=b'), { state: 'b', code: 'a' });
});
