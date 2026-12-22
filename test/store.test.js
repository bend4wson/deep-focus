import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStore, defaults, validate, KEY } from '../public/js/store.js';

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
  const data = { ...defaults(), mode: 'reading', trial: { pending: '8', bag: ['off'], results: [result], ended: false } };
  store.save(data);
  assert.deepEqual(store.load(), data);
});
