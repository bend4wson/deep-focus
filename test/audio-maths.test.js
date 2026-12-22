import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pulseRate } from '../public/js/pulse.js';
import { pinkNoise } from '../public/js/noise.js';

test('pulse rate is the beat subdivision nearest the target, inside 12 to 20 Hz', () => {
  assert.equal(pulseRate(120, 16), 16);
  assert.equal(pulseRate(90, 16), 18);
  assert.equal(pulseRate(120, 8), 8);
  for (let bpm = 40; bpm <= 220; bpm++) {
    const fast = pulseRate(bpm, 16);
    const slow = pulseRate(bpm, 8);
    assert.ok(fast >= 12 && fast <= 20, `${bpm}: ${fast}`);
    assert.ok(slow >= 6 && slow <= 10, `${bpm}: ${slow}`);
    const perBeat = fast / (bpm / 60);
    assert.ok(Math.abs(perBeat - Math.round(perBeat)) < 1e-9);
  }
});

test('pink noise loops without a step at the seam and has unit level', () => {
  const noise = pinkNoise(48_000, 4800);
  let biggest = 0;
  let power = 0;
  for (let i = 1; i < noise.length; i++) biggest = Math.max(biggest, Math.abs(noise[i] - noise[i - 1]));
  for (const v of noise) power += v * v;
  assert.ok(Math.abs(noise[0] - noise.at(-1)) <= biggest);
  assert.ok(Math.abs(Math.sqrt(power / noise.length) - 1) < 1e-6);
});
