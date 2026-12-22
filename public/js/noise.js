/**
 * Pink noise (Paul Kellet's filter) as a seamless loop at unit RMS.
 * The tail past the loop point is crossfaded into the head, so the seam is continuous.
 */
export function pinkNoise(length, fade, rng = Math.random) {
  const raw = new Float32Array(length + fade);
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  for (let i = -4096; i < raw.length; i++) {
    const w = rng() * 2 - 1;
    b0 = 0.99886 * b0 + w * 0.0555179;
    b1 = 0.99332 * b1 + w * 0.0750759;
    b2 = 0.969 * b2 + w * 0.153852;
    b3 = 0.8665 * b3 + w * 0.3104856;
    b4 = 0.55 * b4 + w * 0.5329522;
    b5 = -0.7616 * b5 - w * 0.016898;
    if (i >= 0) raw[i] = b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362;
    b6 = w * 0.115926;
  }
  const out = raw.slice(0, length);
  for (let i = 0; i < fade; i++) {
    const x = (i / fade) * (Math.PI / 2);
    out[i] = raw[i] * Math.sin(x) + raw[length + i] * Math.cos(x);
  }
  let sum = 0;
  for (const v of out) sum += v * v;
  const scale = 1 / Math.sqrt(sum / length);
  for (let i = 0; i < length; i++) out[i] *= scale;
  return out;
}
