import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSessionReducer, idle, breakDue, planComplete } from '../public/js/session.js';

const reduce = createSessionReducer();
const MIN = 60_000;
const start = (plannedMs = 4 * 60 * MIN, breakEveryMs = 60 * MIN) =>
  reduce(idle, { type: 'start', at: 0, plannedMs, breakEveryMs });

/** Audio progress every second from `from` to `to`. */
function listen(state, from, to) {
  for (let at = from + 1000; at <= to; at += 1000) state = reduce(state, { type: 'tick', at });
  return state;
}

test('paused time is not focus time', () => {
  let s = listen(start(), 0, 10 * MIN);
  s = reduce(s, { type: 'pause', at: 10 * MIN });
  s = reduce(s, { type: 'tick', at: 20 * MIN });
  s = reduce(s, { type: 'resume', at: 30 * MIN });
  s = listen(s, 30 * MIN, 35 * MIN);
  assert.equal(s.focusMs, 15 * MIN);
});

test('a sleeping laptop is not focus time, a throttled tab is', () => {
  let s = listen(start(), 0, MIN);
  s = reduce(s, { type: 'tick', at: 2 * MIN }); // 60 s gap: throttled
  assert.equal(s.focusMs, 2 * MIN);
  s = reduce(s, { type: 'tick', at: 62 * MIN }); // an hour asleep
  assert.equal(s.focusMs, 2 * MIN);
  assert.equal(listen(s, 62 * MIN, 63 * MIN).focusMs, 3 * MIN);
});

test('breaks fall due, pause the count, and every third is long', () => {
  let s = start(8 * 60 * MIN);
  let now = 0;
  const lengths = [];
  for (let i = 0; i < 6; i++) {
    s = listen(s, now, (now += 59 * MIN));
    assert.equal(breakDue(s), false);
    s = listen(s, now, (now += MIN));
    assert.equal(breakDue(s), true);
    s = reduce(s, { type: 'break', at: now });
    lengths.push((s.endsAt - now) / MIN);
    const focus = s.focusMs;
    now += 30 * MIN;
    s = reduce(s, { type: 'tick', at: now });
    assert.equal(s.focusMs, focus);
    s = reduce(s, { type: 'end-break', at: now });
    assert.equal(s.status, 'playing');
    assert.equal(breakDue(s), false);
  }
  assert.deepEqual(lengths, [5, 5, 15, 5, 5, 15]);
});

test('a skipped break does not count towards the long one', () => {
  let s = start(8 * 60 * MIN);
  s = reduce(s, { type: 'break', at: 1000 });
  s = reduce(s, { type: 'skip-break', at: 2000 });
  assert.equal(s.breaksTaken, 0);
});

test('no break when reminders are off or the session is nearly over', () => {
  assert.equal(breakDue(listen(start(4 * 60 * MIN, 0), 0, 70 * MIN)), false);
  assert.equal(breakDue(listen(start(60 * MIN), 0, 60 * MIN)), false);
});

test('a planned session completes, an open one never does', () => {
  assert.equal(planComplete(listen(start(60 * MIN), 0, 60 * MIN)), true);
  assert.equal(planComplete(listen(start(null), 0, 600 * MIN)), false);
  const done = reduce(listen(start(null), 0, 5 * MIN), { type: 'end', at: 5 * MIN });
  assert.deepEqual([done.status, done.focusMs], ['finished', 5 * MIN]);
});

test('events that make no sense are ignored', () => {
  assert.equal(reduce(idle, { type: 'pause', at: 1 }), idle);
  const playing = start();
  assert.equal(reduce(playing, { type: 'start', at: 1 }), playing);
  assert.equal(reduce(playing, { type: 'end-break', at: 1 }), playing);
});
