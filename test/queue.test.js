import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyQueue, pickNext, putNext } from '../public/js/queue.js';

const make = (n, set) =>
  Array.from({ length: n }, (_, i) => ({ id: `${set}${i}`, set, artist: `artist${i % 5}`, bpm: 70 + ((i * 13) % 60), seconds: 180 + ((i * 41) % 240) }));
const flow = make(12, 'flow');
const quiet = make(6, 'quiet');
const tracks = [...flow, ...quiet];
const large = [...make(70, 'flow'), ...make(30, 'quiet')];

function seeded(seed) {
  return () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
}

function play(seconds, options, seed = 1, list = tracks) {
  const rng = seeded(seed);
  let queue = emptyQueue;
  const played = [];
  for (let t = 0; t < seconds; ) {
    const picked = pickNext(queue, list, { ...options, focusSeconds: t, isFirst: !played.length }, rng);
    queue = picked.queue;
    played.push({ ...picked.track, at: t });
    t += picked.track.seconds;
  }
  return played;
}

test('8 hours: opens with the chosen track, never repeats immediately, and uses the pool before repeating', () => {
  for (let seed = 1; seed <= 50; seed++) {
    const played = play(8 * 3600, { mode: 'focus', openingId: flow[2].id }, seed);
    assert.equal(played[0].id, flow[2].id);
    const heard = new Set();
    played.forEach((track, i) => {
      assert.notEqual(track.id, played[i - 1]?.id);
      if (heard.has(track.id)) {
        const eligible = track.at >= 600 ? tracks : flow;
        const unheard = eligible.filter((t) => !heard.has(t.id));
        assert.deepEqual(unheard, [], `seed ${seed}: ${track.id} repeated early`);
        heard.clear();
      }
      heard.add(track.id);
    });
  }
});

test('once everything has played, a track stays away for at least half the pool', () => {
  for (let seed = 1; seed <= 50; seed++) {
    const lastAt = new Map();
    play(8 * 3600, { mode: 'reading' }, seed).forEach((track, i) => {
      if (lastAt.has(track.id)) assert.ok(i - lastAt.get(track.id) > quiet.length / 2, `seed ${seed}: ${track.id} came back too soon`);
      lastAt.set(track.id, i);
    });
  }
});

test('a library of 100 tracks plays 8 hours without repeating', () => {
  const played = play(8 * 3600, { mode: 'focus' }, 4, large);
  assert.equal(new Set(played.map((t) => t.id)).size, played.length);
});

test('quiet tracks wait about ten minutes in focus mode, and reading mode plays only them', () => {
  for (let seed = 1; seed <= 20; seed++) {
    assert.ok(play(8 * 3600, { mode: 'focus' }, seed).every((t) => t.at >= 600 || t.set === 'flow'));
    assert.ok(play(8 * 3600, { mode: 'reading' }, seed).every((t) => t.set === 'quiet'));
  }
});

test('energy mode opens with its chosen track and plays only energetic ones, which stay out of the other modes', () => {
  const energy = make(9, 'energy');
  const all = [...tracks, ...energy];
  const played = play(8 * 3600, { mode: 'energy', openingId: energy[4].id }, 2, all);
  assert.equal(played[0].id, energy[4].id);
  assert.ok(played.every((t) => t.set === 'energy'));
  for (const mode of ['focus', 'reading']) assert.ok(play(8 * 3600, { mode }, 2, all).every((t) => t.set !== 'energy'));
});

test('favourites come up sooner but do not repeat early', () => {
  const favourites = [flow[7].id];
  const meanPosition = (options) => {
    let sum = 0;
    for (let seed = 1; seed <= 200; seed++) {
      const order = play(3 * 3600, { mode: 'focus', ...options }, seed * 7919).map((t) => t.id);
      const first = order.indexOf(favourites[0]);
      sum += first < 0 ? order.length : first;
    }
    return sum / 200;
  };
  assert.ok(meanPosition({ favourites }) < meanPosition({}) * 0.75);
  const heard = play(8 * 3600, { mode: 'focus', favourites }, 3, large).map((t) => t.id);
  assert.equal(new Set(heard).size, heard.length);
});

test('blocked tracks never play, unless every track is blocked', () => {
  const blocked = [flow[0].id, quiet[0].id];
  assert.ok(play(8 * 3600, { mode: 'focus', blocked, openingId: flow[0].id }).every((t) => !blocked.includes(t.id)));
  const everything = tracks.map((t) => t.id);
  assert.ok(play(3600, { mode: 'focus', blocked: everything }).length > 5);
});

test('two tracks alternate, one track repeats, none gives nothing', () => {
  const two = play(3600, { mode: 'focus' }, 3, flow.slice(0, 2));
  two.forEach((t, i) => assert.notEqual(t.id, two[i - 1]?.id));
  assert.equal(new Set(play(2000, { mode: 'focus' }, 3, flow.slice(0, 1)).map((t) => t.id)).size, 1);
  assert.equal(pickNext(emptyQueue, [], { mode: 'focus' }, Math.random).track, null);
});

test('prefers a small tempo step and a different artist', () => {
  const t = (id, bpm, artist) => ({ id, bpm, artist, set: 'flow', seconds: 200 });
  const list = [t('a', 100, 'x'), t('near', 102, 'y'), t('far', 160, 'y'), t('same', 100, 'x')];
  const rng = seeded(9);
  const counts = { near: 0, far: 0, same: 0 };
  for (let i = 0; i < 300; i++) counts[pickNext({ played: ['a'], last: 'a' }, list, { mode: 'focus' }, rng).track.id]++;
  assert.equal(counts.same, 0);
  assert.ok(counts.near > counts.far * 10);
});

test('only favourites means only those, from any mode, without a repeat in a row', () => {
  const favourites = [flow[2].id, quiet[0].id, flow[9].id];
  for (const mode of ['focus', 'reading']) {
    const heard = play(3 * 3600, { mode, favourites, onlyFavourites: true }, 5).map((t) => t.id);
    assert.deepEqual([...new Set(heard)].sort(), [...favourites].sort());
    assert.ok(heard.every((id, i) => id !== heard[i - 1]));
  }
  assert.ok(play(3600, { mode: 'focus', favourites: [], onlyFavourites: true }, 5).length > 5);
});

test('a track put next by hand counts as heard, and picking goes on from it', () => {
  const after = putNext({ played: [flow[1].id, flow[2].id], last: flow[2].id }, flow[1]);
  assert.deepEqual(after, { played: [flow[2].id, flow[1].id], last: flow[1].id });
  assert.notEqual(pickNext(after, [flow[1], flow[2], flow[3]], { mode: 'focus' }, Math.random).track.id, flow[1].id);
});
