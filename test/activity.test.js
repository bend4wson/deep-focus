import { test } from 'node:test';
import assert from 'node:assert/strict';
import { credit, dayStart, summary, MAX_ENTRIES } from '../public/js/activity.js';

const MIN = 60_000;

test('a session adds up in one entry, whatever arrives when', () => {
  let log = credit([], { at: 5, mode: 'focus', focusMs: 20_000 });
  log = credit(log, { at: 5, mode: 'focus', focusMs: 40_000, friends: 2 });
  log = credit(log, { at: 5, mode: 'focus', tasks: 1, friends: 1 });
  assert.deepEqual(log, [{ at: 5, mode: 'focus', focusMs: MIN, tasks: 1, friends: 2 }]);
  assert.equal(credit(log, { at: 5, mode: 'focus', tasks: -3 })[0].tasks, 0);
});

test('totals cover today and the last seven days, and very short sessions are not listed', () => {
  const now = new Date(2026, 11, 22, 18).getTime();
  const log = [
    { at: dayStart(now, 7) + 1, focusMs: 100 * MIN }, { at: dayStart(now, 6), focusMs: 10 * MIN },
    { at: dayStart(now), focusMs: 5 * MIN }, { at: now, focusMs: MIN / 2 },
  ];
  const { entries, today, week } = summary(log, now);
  assert.deepEqual([today, week], [5.5 * MIN, 15.5 * MIN]);
  assert.deepEqual(entries.map((e) => e.at), [log[2].at, log[1].at, log[0].at]);
});

test('the record does not grow for ever', () => {
  const log = Array.from({ length: MAX_ENTRIES }, (_, i) => ({ at: i, focusMs: 0, tasks: 0, friends: 0 }));
  const next = credit(log, { at: 9999, mode: 'focus' });
  assert.deepEqual([next.length, next[0].at, next.at(-1).at], [MAX_ENTRIES, 1, 9999]);
});
