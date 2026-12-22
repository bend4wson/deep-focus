import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as t from '../public/js/trial.js';

const hour = 3_600_000;
const rating = { focus: 5, drifted: 2, guess: '8', focusMs: hour, date: '2030-01-01' };

function run(trial, n, extra = {}) {
  for (let i = 0; i < n; i++) trial = t.rate(t.assign(trial, Math.random), { ...rating, ...extra });
  return trial;
}

test('every block of three holds each condition once', () => {
  const trial = run(t.newTrial(), 30);
  for (let i = 0; i < 30; i += 3) {
    assert.deepEqual(trial.results.slice(i, i + 3).map((r) => r.condition).sort(), ['16', '8', 'off']);
  }
});

test('short or abandoned sessions keep the same assignment', () => {
  const first = t.assign(t.newTrial(), Math.random);
  const short = t.rate(first, { ...rating, focusMs: 19 * 60_000 });
  assert.equal(short.results.length, 0);
  assert.equal(t.assign(short, Math.random).pending, first.pending);
});

test('nothing is revealed until complete or ended', () => {
  let trial = run(t.newTrial(), 104);
  assert.equal(t.results(trial), null);
  assert.deepEqual(t.progress(trial), { rated: 104, total: 105, perCondition: 35 });
  trial = run(trial, 1);
  const results = t.results(trial);
  assert.equal(results.complete, true);
  assert.deepEqual(results.conditions.map((c) => c.sessions), [35, 35, 35]);
  assert.equal(results.guessing, 'chance');
  assert.equal(t.assign(trial, Math.random).pending, null);
});

test('ending early reveals means and stops allocation', () => {
  const trial = t.endTrial(run(t.newTrial(), 6));
  const results = t.results(trial);
  assert.equal(results.complete, false);
  assert.equal(results.guessing, 'too-few');
  assert.ok(results.conditions.every((c) => c.focus === 5 && c.drifted === 2));
  assert.equal(t.assign(trial, Math.random).pending, null);
});

test('rejects ratings out of range', () => {
  const pending = t.assign(t.newTrial(), Math.random);
  for (const bad of [{ focus: 0 }, { focus: 8 }, { drifted: -1 }, { drifted: 1.5 }, { guess: '40' }]) {
    assert.equal(t.rate(pending, { ...rating, ...bad }), pending);
  }
});

test('switching the pulses mid-session redraws the condition and keeps the balance', () => {
  let trial = t.assign(run(t.newTrial(), 1), Math.random);
  const spoiled = trial.pending;
  trial = t.unblind(trial, Math.random);
  assert.equal(trial.pending, null);
  assert.equal(trial.bag.length, 5);
  trial = run(trial, 5);
  assert.deepEqual(trial.results.map((r) => r.condition).sort(), ['16', '16', '8', '8', 'off', 'off']);
  const next = new Set(Array.from({ length: 200 }, () => t.assign(t.unblind({ ...t.newTrial(), pending: spoiled }, Math.random), Math.random).pending));
  assert.equal(next.size, 3);
});
