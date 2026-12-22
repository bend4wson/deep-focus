// Musical subdivisions of the beat: halves, quarters, triplets and so on.
const SUBDIVISIONS = [1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48];

/** The subdivision of the track's beat nearest to the target rate, within a quarter of it. */
export function pulseRate(bpm, target) {
  const beat = bpm / 60;
  const inRange = SUBDIVISIONS.map((n) => n * beat).filter((hz) => hz >= target * 0.75 && hz <= target * 1.25);
  if (!inRange.length) return target;
  return inRange.reduce((best, hz) => (Math.abs(hz - target) < Math.abs(best - target) ? hz : best));
}
