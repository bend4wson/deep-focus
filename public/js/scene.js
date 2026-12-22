// Still water under a low sun. Rings spread from beneath it, and the light on them settles as the session goes on.

const FRAME_MS = 1000 / 30;
const SQUASH = 0.62; // the pond is seen at an angle
const SEGMENTS = 120;
const INK = '#edf3e8';
const LIGHT = '#f4b73f';
const lerp = (a, b, t) => a + (b - a) * t;

export function createScene(canvas, { level, depth, pace = () => 1 }) {
  const g = canvas.getContext('2d');
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  let width = 0, height = 0, frame = 0, last = 0;
  let offset = 0, time = 0, swell = 0, settled = depth(), brisk = pace();
  let moved = 0, to = 0; // 1 is where the landscape has its sun

  function resize() {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    draw();
  }

  /** One ring's outline between two angles. The water is roughest near the middle. */
  function trace(cx, cy, r, from, to) {
    const amp = Math.min(r * 0.06, 1.2 + swell * 26 * Math.exp(-r / 600));
    const steps = Math.max(6, Math.ceil((SEGMENTS * (to - from)) / (Math.PI * 2)));
    g.beginPath();
    for (let i = 0; i <= steps; i++) {
      const a = lerp(from, to, i / steps);
      const wave = Math.sin(3 * a + r * 0.018 + time * 0.21) + 0.55 * Math.sin(5 * a - r * 0.011 - time * 0.13);
      const x = cx + Math.cos(a) * (r + amp * wave);
      const y = cy + Math.sin(a) * (r + amp * wave) * SQUASH;
      if (i) g.lineTo(x, y);
      else g.moveTo(x, y);
    }
    g.stroke();
  }

  function draw() {
    const narrow = width < 700;
    const corner = narrow && document.body.classList.contains('welcoming'); // clear of the words
    // The landscape draws its own sun; this one glides to the same spot while the two dissolve into each other.
    const there = Math.min(width * (narrow ? 0.25 : 0.135), height * 0.23);
    const cx = width * (corner ? 0.86 : lerp(narrow ? 0.82 : 0.69, narrow ? 0.64 : 0.69, moved));
    const cy = corner ? 64 : lerp(height * (narrow ? 0.24 : 0.36), height * (narrow ? 0.31 : 0.45) - there * lerp(0.5, -0.1, depth()), moved);
    const radius = corner ? 48 : lerp(Math.min(width * (narrow ? 0.25 : 0.135), height * (narrow ? 0.12 : 0.23)), there, moved);
    const spacing = lerp(24, 46, settled);
    const reach = Math.hypot(Math.max(cx, width - cx), Math.max(cy, height - cy) / SQUASH);
    g.clearRect(0, 0, width, height);
    g.fillStyle = LIGHT;
    g.beginPath();
    g.arc(cx, cy, radius, 0, Math.PI * 2);
    g.fill();
    for (let r = (offset % spacing) + radius * 1.12; r < reach; r += spacing) {
      const born = Math.min(1, (r - radius * 1.12) / 60); // rings arrive softly
      const far = Math.max(0, 1 - r / (reach * 0.9));
      const ring = r / SQUASH ** 0.5;
      g.strokeStyle = INK;
      g.lineWidth = 1;
      g.globalAlpha = born * (0.05 + 0.24 * far ** 1.6);
      trace(cx, cy, ring, 0, Math.PI * 2);
      // Light caught on the near side of each ring, drawing a path towards the viewer.
      // Ragged while the water is restless; an even, narrowing path once it settles.
      const ragged = (1 - settled) * (0.3 + swell * 0.25) + 0.04;
      const half = radius * (0.66 + ragged * Math.sin(r * 0.047 + time * 0.4)) * (1 - 0.45 * (1 - far));
      const lean = Math.sin(r * 0.031 - time * 0.23) * radius * 0.5 * ragged;
      const middle = Math.PI / 2 - lean / ring;
      const spread = Math.asin(Math.min(1, half / ring));
      g.strokeStyle = LIGHT;
      g.lineCap = 'round';
      g.lineWidth = lerp(2, 5, far);
      // On a phone the timer sits on the path, so the light dims before it gets there.
      const low = narrow ? (cy + ring * SQUASH) / height : 0;
      const clear = Math.min(1, Math.max(0.2, 1 - (low - 0.38) / 0.07));
      g.globalAlpha = born * 0.85 * far ** 1.3 * clear;
      if (!corner) trace(cx, cy, ring, middle - spread, middle + spread);
    }
    g.globalAlpha = 1;
  }

  function tick(now) {
    frame = requestAnimationFrame(tick);
    if (now - last < FRAME_MS - 2) return;
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    time += dt;
    // Both eased over more than a second, so nothing can flicker or pulse.
    swell += (level() - swell) * (1 - Math.exp(-dt / 1.4));
    settled += (depth() - settled) * (1 - Math.exp(-dt / 4));
    brisk += (pace() - brisk) * (1 - Math.exp(-dt / 2));
    moved += (to - moved) * (1 - Math.exp(-dt / 0.35));
    offset += lerp(8, 2.2, settled) * brisk * dt;
    draw();
  }

  function run() {
    cancelAnimationFrame(frame);
    frame = 0;
    if (document.hidden || canvas.hidden) return;
    if (still.matches) {
      swell = 0;
      settled = depth();
      moved = to;
      draw();
    } else {
      last = performance.now();
      frame = requestAnimationFrame(tick);
    }
  }

  new ResizeObserver(resize).observe(canvas);
  document.addEventListener('visibilitychange', run);
  still.addEventListener('change', run);
  run();

  return {
    show(on) {
      if (canvas.hidden === !on) return;
      canvas.hidden = !on;
      moved = to;
      if (on) resize();
      run();
    },
    /** Whether the sun should be where the landscape has its own. */
    meet(landscape) {
      to = landscape ? 1 : 0;
      if (still.matches) run();
    },
    /** Redraw the still composition after the depth has moved on. */
    refresh() {
      if (still.matches && Math.abs(depth() - settled) > 0.05) run();
    },
  };
}
