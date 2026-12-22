import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as p from '../public/js/progress.js';

const hours = (n) => ({ focusMs: n * 3_600_000, tasks: 0 });

test('levels come from focused time and each takes an hour longer', () => {
  assert.deepEqual([0, 0.99, 1, 2.99, 3, 6, 45].map((h) => p.levelOf(hours(h)).level), [1, 1, 2, 2, 3, 4, 10]);
  const { share, left } = p.levelOf(hours(2));
  assert.equal(share, 0.5);
  assert.equal(left, 60);
});

test('a task pays once, however often it is ticked', () => {
  let tasks = p.addTask([], '  write   the intro ', 'a');
  assert.equal(tasks[0].text, 'write the intro');
  let result = p.setDone(tasks, 'a', true, true);
  assert.equal(result.earned, true);
  result = p.setDone(result.tasks, 'a', false, true);
  result = p.setDone(result.tasks, 'a', true, true);
  assert.equal(result.earned, false);
  assert.equal(result.tasks[0].done, true);
});

test('many small tasks do not outrun the focus time', () => {
  assert.equal(p.mayEarn(0, 0), true);
  assert.equal(p.mayEarn(0, 1), false);
  assert.equal(p.mayEarn(10 * 60_000, 1), true);
  assert.equal(p.mayEarn(10 * 60_000, 2), false);
});

test('empty, endless and too many tasks are refused or cut', () => {
  assert.deepEqual(p.addTask([], '   ', 'a'), []);
  assert.equal(p.addTask([], 'x'.repeat(500), 'a')[0].text.length, p.MAX_TASK_LENGTH);
  const full = Array.from({ length: p.MAX_TASKS }, (_, i) => ({ id: `${i}` }));
  assert.equal(p.addTask(full, 'one more', 'z'), full);
});
