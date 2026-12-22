import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStore, defaults, validate, validSnapshot, KEY } from '../public/js/store.js';

const memory = (initial) => {
  const map = new Map(initial === undefined ? [] : [[KEY, initial]]);
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, v) };
};

test('corrupt, missing or unavailable storage gives the defaults', () => {
  for (const stored of [undefined, '{nope', '42', 'null', '[]']) {
    const storage = memory(stored);
    assert.deepEqual(createStore(() => storage).load(), defaults());
  }
  const blocked = createStore(() => { throw new Error('SecurityError'); });
  assert.deepEqual(blocked.load(), defaults());
  assert.equal(blocked.save(defaults()), false);
});

test('keeps good fields and replaces bad ones', () => {
  const loaded = validate({ hours: 8, volume: 7, depth: '1', breakMinutes: 61, blocked: ['a', 3], pulses: { focus: 'blind', reading: 'loud' } });
  assert.equal(loaded.hours, 8);
  assert.equal(loaded.volume, defaults().volume);
  assert.equal(loaded.depth, defaults().depth);
  assert.equal(loaded.breakMinutes, 60);
  assert.deepEqual(loaded.blocked, ['a']);
  assert.deepEqual(loaded.pulses, { focus: 'blind', energy: 'off', reading: 'off' });
});

test('keeps the opening chosen before each mode had its own', () => {
  assert.deepEqual(validate({ openingId: 'a' }).openings, { focus: 'a', energy: null, reading: null });
  assert.deepEqual(validate({ openingId: 'a', openings: { focus: 'b', energy: 'c', reading: 4 } }).openings, { focus: 'b', energy: 'c', reading: null });
});

test('round trip, including blind test results', () => {
  const storage = memory();
  const store = createStore(() => storage);
  const result = { condition: '16', guess: 'off', focus: 4, drifted: 1 };
  const data = { ...defaults(), activity: [{ at: 5, mode: 'focus', focusMs: 60_000, tasks: 1, friends: 2, note: 'Intro', public: true, edited: 7 }], mode: 'reading', trial: { pending: '8', bag: ['off'], results: [result], ended: false } };
  store.save(data);
  assert.deepEqual(store.load(), data);
});

test('a session survives a reload, but is not taken from a tab that still plays it', () => {
  const raw = {
    session: { status: 'playing', plannedMs: 14_400_000, breakEveryMs: 3_600_000, focusMs: 5_000_000, sinceBreakMs: 1_400_000, breaksTaken: 1, lastAt: 1 },
    trackId: 'a', position: 93.5, queue: { played: ['b', 'a'], last: 'a' }, blind: null, startedAt: 9e11, shared: null, savedAt: 1e12, closed: true,
  };
  const back = validSnapshot(raw, 1e12 + 1000);
  assert.equal(back.session.status, 'paused');
  assert.equal(back.session.focusMs, 5_000_000);
  assert.equal(back.position, 93.5);
  assert.equal(back.startedAt, 9e11);
  assert.deepEqual(back.queue, raw.queue);
  assert.equal(validSnapshot({ ...raw, closed: false }, 1e12 + 1000), null);
  assert.ok(validSnapshot({ ...raw, closed: false }, 1e12 + 60_000));
  assert.equal(validSnapshot(raw, 1e12 + 13 * 3_600_000), null);
  assert.equal(validSnapshot({ ...raw, session: { status: 'finished' } }, 1e12), null);
  const onBreak = validSnapshot({ ...raw, session: { ...raw.session, status: 'on-break', endsAt: 1e12 + 9 } }, 1e12);
  assert.deepEqual([onBreak.session.status, onBreak.session.endsAt], ['on-break', 1e12 + 9]);
  for (const bad of [null, 5, {}, { session: null }]) assert.equal(validSnapshot(bad, 0), null);
});
