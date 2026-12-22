import test from 'node:test';
import assert from 'node:assert/strict';
import { formatSpan } from '../public/js/ui.js';

test('time focused is given to the minute, and only a full hour reads as whole hours', () => {
  const minutes = (m) => formatSpan(m * 60_000);
  assert.deepEqual([0, 59, 60, 61, 65, 119, 120, 121].map(minutes), ['0 min', '59 min', '1 h', '1 h 1 min', '1 h 5 min', '1 h 59 min', '2 h', '2 h 1 min']);
  assert.equal(formatSpan(59.9 * 60_000), '59 min');
});
