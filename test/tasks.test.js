import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as p from '../public/js/tasks.js';

test('tasks are tidied and can be ticked and unticked', () => {
  const tasks = p.addTask([], '  write   the intro ', 'a');
  assert.equal(tasks[0].text, 'write the intro');
  assert.equal(p.setDone(tasks, 'a', true)[0].done, true);
  assert.equal(p.setDone(p.setDone(tasks, 'a', true), 'a', false)[0].done, false);
});

test('empty, endless and too many tasks are refused or cut', () => {
  assert.deepEqual(p.addTask([], '   ', 'a'), []);
  assert.equal(p.addTask([], 'x'.repeat(500), 'a')[0].text.length, p.MAX_TASK_LENGTH);
  const full = Array.from({ length: p.MAX_TASKS }, (_, i) => ({ id: `${i}` }));
  assert.equal(p.addTask(full, 'one more', 'z'), full);
});
