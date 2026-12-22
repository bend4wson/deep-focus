// A dark plain at dusk, crossed slowly and low towards the sun. It thins out and dims as the session goes on.

const FRAME_MS = 1000 / 30;
const ARRIVAL = 60;
const CELL = 8;
const COLS = 200;
const ROWS = 84;
const FAR = 640;
const PERIOD = 1024; // the land repeats after this distance, well past what the fog lets through
const TOWERS = 30;
const SQUARE = [0, 1, 2, 2, 1, 3];

const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (t) => t * t * (3 - 2 * t);
const wrap = (x, size) => ((x % size) + size) % size;
const scatter = (n) => wrap(Math.sin(n * 127.1 + 11.7) * 4375.85, 1);

// Distances are ahead of the camera. Even towers stay; odd ones fade out as the session settles.
const towers = Array.from({ length: TOWERS }, (_, i) => {
  const aside = 54 + 100 * scatter(i) ** 1.3;
  return {
    x: (i % 4 < 2 ? -1 : 1) * aside,
    z: ((i + 0.8 * scatter(i + 50)) * PERIOD) / TOWERS,
    width: 4 + 5 * scatter(i + 100),
    height: aside * (0.24 + 0.3 * scatter(i + 150)), // so none looms as it passes
    stays: i % 2 === 0,
  };
});

const trails = [
  { x: 4, z: 120, speed: 9, stays: 1 },
  { x: -4, z: 330, speed: 12, stays: 0.8 },
  { x: 2, z: 560, speed: 10, stays: 0 },
  { x: -2, z: 700, speed: 8, stays: 0 },
  { x: -10, z: 200, speed: 11, stays: 0 },
];
const TRAIL_LOOP = 900;

const COMMON = `#version 300 es
precision highp float;
uniform vec4 lens; // vanishing point x and y, focal length, height, all in pixels
uniform vec2 size;
uniform vec4 text; // right edge and its fade, top edge and its fade, in pixels
uniform float settled, glow;
`;

const PROJECT = `
vec4 project(vec3 p) {
  return vec4((lens.xy * p.z + lens.z * p.xy) * 2.0 / size - p.z, p.z * 1.001 - 1.0, p.z);
}
`;

const SHADE = `
const vec3 LIGHT = vec3(0.957, 0.718, 0.247);
const vec3 LINE = vec3(0.46, 0.72, 0.61);

vec3 dusk(vec2 at) {
  vec2 p = (at - lens.xy) / lens.w;
  vec3 c = mix(vec3(0.030, 0.098, 0.086), vec3(0.082, 0.215, 0.182), exp(-abs(p.y) * 6.0));
  c += vec3(0.30, 0.16, 0.05) * exp(-length(p * vec2(1.0, 2.4)) * 4.2);
  c += vec3(0.50, 0.23, 0.05) * exp(0.4 - length(vec3(p * vec2(1.0, 4.5), 0.08)) * 5.0);
  return c * mix(1.0, 0.62, settled);
}

// 1 where text and controls sit, 0 where the scene has the screen to itself.
float under(vec2 at) {
  return (1.0 - smoothstep(text.x, text.x + text.y, at.x)) * (1.0 - smoothstep(text.z, text.z + text.w, at.y));
}

// Behind text nothing gets brighter than small grey lettering can stand (4.5 to 1).
vec3 hush(vec3 c, float words) {
  return c * min(1.0, mix(0.75, 0.27, words) / max(c.r, max(c.g, c.b)));
}

// Still noise, so the long gradients do not band.
vec3 dither(vec3 c, vec2 at) {
  return c + (fract(52.9829189 * fract(dot(at, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0;
}

// A line that fades to its average brightness once it is thinner than a pixel, instead of shimmering.
float stroke(float d, float px, float wide, float every) {
  float want = min(wide, px * 0.75);
  float drawn = max(want, px * 0.5);
  float line = clamp((drawn - d) / px + 0.5, 0.0, 1.0) * want / drawn;
  return mix(line, 2.0 * want / every, smoothstep(0.12, 0.4, px / every));
}
`;

const FULL_VERTEX = `${COMMON}
void main() {
  gl_Position = vec4(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0, 0.0, 1.0);
}`;

const SKY = `${COMMON}${SHADE}
uniform vec2 sun; // centre height and radius
out vec4 colour;
void main() {
  vec2 at = gl_FragCoord.xy;
  vec3 c = dusk(at);
  float r = length(at - vec2(lens.x, sun.x));
  float up = (at.y - lens.y) / sun.y;
  float disc = clamp(sun.y - r + 0.5, 0.0, 1.0) * smoothstep(-0.02, 0.38, up);
  vec3 face = mix(vec3(0.88, 0.47, 0.16), LIGHT, smoothstep(0.0, 1.0, up));
  colour = vec4(dither(mix(c, face * mix(1.0, 0.66, settled), disc), at), 1.0);
}`;

const LAND_VERTEX = `${COMMON}${PROJECT}
uniform vec3 eye; // x, height, distance into the current cell
uniform float row; // cells travelled
out vec2 cell;
out vec3 place;
void main() {
  float ahead = float(${ROWS} - gl_VertexID / ${COLS + 1});
  float across = float(gl_VertexID % ${COLS + 1} - ${COLS / 2});
  cell = vec2(across, row + ahead);
  float x = across * ${CELL}.0;
  float t = cell.y * ${((2 * Math.PI * CELL) / PERIOD).toFixed(9)};
  float ridge = 30.0 + 17.0 * sin(x * 0.019 + 3.0 * t) + 15.0 * sin(x * 0.043 - 7.0 * t + 1.0)
    + 8.0 * sin(x * 0.11 + 13.0 * t) + 4.0 * sin(x * 0.23 - 22.0 * t);
  float rise = smoothstep(72.0, 330.0, abs(x));
  place = vec3(x, max(ridge, 0.0) * rise, ahead * ${CELL}.0 - eye.z);
  gl_Position = project(place - vec3(eye.xy, 0.0));
}`;

const LAND = `${COMMON}${SHADE}
uniform vec3 trails[${trails.length}]; // x, distance of the head, strength
in vec2 cell;
in vec3 place;
out vec4 colour;

// Every other line goes as the session settles.
float lines(float at) {
  float px = length(vec2(dFdx(at), dFdy(at)));
  float kept = abs(fract(at * 0.5 + 0.5) - 0.5) * 2.0;
  float gone = abs(fract(at * 0.5) - 0.5) * 2.0;
  float haze = 0.10 * mix(exp(-kept * 14.0) + (1.0 - settled) * exp(-gone * 14.0), 0.1, smoothstep(0.1, 0.5, px));
  return stroke(kept, px, 0.012, 2.0) + (1.0 - settled) * stroke(gone, px, 0.012, 2.0) + haze;
}

void main() {
  vec2 at = gl_FragCoord.xy;
  vec2 p = (at - lens.xy) / lens.w;
  float words = under(at);
  float clear = mix(1.0, 0.45, words) * mix(0.6, 1.0, smoothstep(-0.52, -0.3, p.y));
  float along = lines(cell.x);
  float over = lines(cell.y);
  float near = smoothstep(2.0, 26.0, place.z);

  // The sun's path across the plain, caught mostly on the lines that face it.
  float path = exp(-pow(p.x / 0.13, 2.0)) * exp(p.y * 3.2) * clear;
  vec3 c = vec3(0.026, 0.086, 0.075) + vec3(0.010, 0.022, 0.018) * smoothstep(0.0, 60.0, place.y);
  c += LIGHT * path * 0.15 * mix(1.0, 0.55, settled);
  float power = 0.62 * glow * mix(0.35, 1.0, near) * clear;
  c += LINE * along * power;
  c += mix(LINE, LIGHT * 1.4, min(1.0, path * 1.5)) * over * power;

  float px = fwidth(place.x);
  for (int i = 0; i < ${trails.length}; i++) {
    float d = abs(place.x - trails[i].x);
    float behind = trails[i].y - place.z;
    float tail = smoothstep(0.0, 5.0, behind) * exp(-max(behind, 0.0) / 90.0);
    float light = 1.3 * stroke(d, px, 0.35, 60.0) + 0.22 * exp(-d / 1.6);
    c += mix(LIGHT, vec3(0.93, 0.95, 0.91), 0.25) * light * tail * trails[i].z * clear;
  }

  float fog = 1.0 - exp(-pow(place.z / 300.0, 1.5));
  c = hush(mix(c, dusk(at), fog), words);
  colour = vec4(dither(c, at), 1.0 - smoothstep(${FAR * 0.7}.0, ${FAR}.0, place.z));
}`;

const TOWER_VERTEX = `${COMMON}${PROJECT}
uniform vec3 eye;
uniform vec4 towers[${TOWERS}]; // x, distance, width, height
uniform float shown[${TOWERS}];
out vec2 wall;
out float ahead;
flat out vec2 extent;
flat out float presence;
void main() {
  vec4 tower = towers[gl_InstanceID];
  int side = gl_VertexID / 6;
  int corner = int[6](${SQUARE})[gl_VertexID % 6];
  float u = float(corner & 1), v = float(corner >> 1);
  float a = float(side) * 1.5707963;
  vec2 foot = mat2(cos(a), sin(a), -sin(a), cos(a)) * vec2(u - 0.5, -0.5) * tower.z;
  extent = tower.zw;
  wall = vec2(u, v) * extent;
  ahead = tower.y + foot.y;
  presence = shown[gl_InstanceID];
  gl_Position = project(vec3(tower.x + foot.x - eye.x, v * tower.w - eye.y, ahead));
}`;

const TOWER = `${COMMON}${SHADE}
in vec2 wall;
in float ahead;
flat in vec2 extent;
flat in float presence;
out vec4 colour;
void main() {
  vec2 at = gl_FragCoord.xy;
  vec2 px = fwidth(wall);
  float edge = stroke(min(wall.x, extent.x - wall.x), px.x, 0.12, extent.x);
  float top = stroke(extent.y - wall.y, px.y, 0.12, extent.y);
  float seam = stroke(abs(wall.x - extent.x * 0.5), px.x, 0.1, extent.x) * smoothstep(0.35, 0.95, wall.y / extent.y);
  vec3 c = vec3(0.020, 0.068, 0.060);
  c += (LINE * max(edge, top) * 0.5 * smoothstep(0.0, 0.5, wall.y / extent.y) + LIGHT * seam * 0.6) * glow;
  float fog = 1.0 - exp(-pow(ahead / 330.0, 1.5));
  colour = vec4(dither(hush(mix(c, dusk(at), fog), under(at)), at), presence);
}`;

export function createGrid(canvas, { level, depth, pace = () => 1 }) {
  // Without a real GPU this would cost more than it gives, so the caller keeps its 2D scene.
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: true, powerPreference: 'low-power', failIfMajorPerformanceCaveat: true });
  if (!gl) return null;

  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const listeners = new AbortController();
  const { signal } = listeners;
  let programs = null, indices = null, vao = null;
  let frame = 0, last = 0, dpr = 1, narrow = false;
  let clock = 0, travel = 0, flown = 0, swell = 0, settled = depth(), brisk = pace();

  function program(vertex, fragment) {
    const id = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(id, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(id);
    if (!gl.getProgramParameter(id, gl.LINK_STATUS)) return null;
    const at = {};
    for (let i = gl.getProgramParameter(id, gl.ACTIVE_UNIFORMS) - 1; i >= 0; i--) {
      const name = gl.getActiveUniform(id, i).name.replace('[0]', '');
      at[name] = gl.getUniformLocation(id, name);
    }
    return { id, at };
  }

  function setup() {
    programs = [program(FULL_VERTEX, SKY), program(LAND_VERTEX, LAND), program(TOWER_VERTEX, TOWER)];
    if (!programs.every(Boolean)) return false;
    // Farthest row first, so nearer hills blend over the ones behind.
    const order = new Uint16Array(COLS * ROWS * 6);
    for (let i = 0; i < COLS * ROWS; i++) {
      const corner = i + Math.floor(i / COLS);
      SQUARE.forEach((s, j) => { order[i * 6 + j] = corner + (s & 1) + (s >> 1) * (COLS + 1); });
    }
    vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    indices = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indices);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, order, gl.STATIC_DRAW);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    return true;
  }

  function resize() {
    narrow = canvas.clientWidth < 700;
    dpr = Math.min(devicePixelRatio || 1, narrow ? 1.25 : 1.5);
    const width = Math.max(1, Math.round(canvas.clientWidth * dpr));
    const height = Math.max(1, Math.round(canvas.clientHeight * dpr));
    if (width === canvas.width && height === canvas.height) return;
    canvas.width = width;
    canvas.height = height;
    draw();
  }

  function draw() {
    if (gl.isContextLost()) return;
    const { width, height } = canvas;
    const arrived = still.matches ? 1 : smooth(Math.min(1, clock / ARRIVAL));
    const horizon = height * (narrow ? 0.69 : 0.55);
    const radius = Math.min(width * (narrow ? 0.25 : 0.135), height * 0.23);
    const eye = [3 * Math.sin(clock * 0.03), lerp(12, 5, arrived), travel % CELL];
    const [sky, land, tower] = programs;

    function use({ id, at }) {
      gl.useProgram(id);
      gl.uniform4f(at.lens, width * (narrow ? 0.64 : 0.69), horizon, Math.max(width, height) * 0.62, height);
      gl.uniform2f(at.size, width, height);
      gl.uniform1f(at.settled, settled);
      gl.uniform1f(at.glow, lerp(1, 0.6, settled) * (1 + 0.25 * swell));
      // Bottom left on a wide screen, the lower 500 or so points of a phone.
      if (narrow) gl.uniform4f(at.text, width, 1, 500 * dpr, 80 * dpr);
      else gl.uniform4f(at.text, Math.max(width * 0.5, 730 * dpr), height * 0.2, height, 1);
      gl.uniform3fv(at.eye, eye);
    }

    gl.viewport(0, 0, width, height);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    use(sky);
    gl.uniform2f(sky.at.sun, horizon + radius * lerp(0.5, -0.1, settled), radius);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    use(land);
    gl.uniform1f(land.at.row, Math.floor(travel / CELL));
    gl.uniform3fv(land.at.trails, trails.flatMap(({ x, z, speed, stays }) => {
      const head = wrap(z + flown * speed, TRAIL_LOOP);
      const seen = smooth(Math.min(1, Math.max(0, (head - 20) / 90))) * smooth(Math.min(1, (TRAIL_LOOP - head) / 200));
      return [x * CELL, head, seen * lerp(1, stays * 0.6, settled)];
    }));
    gl.drawElements(gl.TRIANGLES, COLS * ROWS * 6, gl.UNSIGNED_SHORT, 0);

    use(tower);
    const ahead = towers.map((t) => ({ ...t, z: wrap(t.z - travel + 40, PERIOD) - 40 })).sort((a, b) => b.z - a.z);
    gl.uniform4fv(tower.at.towers, ahead.flatMap((t) => [t.x, t.z, t.width, t.height]));
    gl.uniform1fv(tower.at.shown, ahead.map((t) => smooth(Math.min(1, Math.max(0, (FAR - t.z) / 200))) * (t.stays ? 1 : 1 - settled)));
    gl.enable(gl.CULL_FACE);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 24, TOWERS);
    gl.disable(gl.CULL_FACE);
  }

  function tick(now) {
    frame = requestAnimationFrame(tick);
    if (now - last < FRAME_MS - 2) return;
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    // All eased over seconds, so nothing can flicker or pulse.
    swell += (level() - swell) * (1 - Math.exp(-dt / 4));
    settled += (depth() - settled) * (1 - Math.exp(-dt / 8));
    brisk += (pace() - brisk) * (1 - Math.exp(-dt / 4));
    const arrived = smooth(Math.min(1, clock / ARRIVAL));
    const drift = lerp(lerp(7, 3, arrived), 1, settled) * brisk;
    clock += dt;
    travel = (travel + drift * dt) % PERIOD;
    flown += lerp(1, 0.3, settled) * brisk * dt;
    draw();
  }

  function run() {
    cancelAnimationFrame(frame);
    frame = 0;
    if (document.hidden || gl.isContextLost()) return;
    if (still.matches) {
      swell = 0;
      settled = depth();
      draw();
    } else {
      last = performance.now();
      frame = requestAnimationFrame(tick);
    }
  }

  if (!setup()) return null;
  resize();
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  document.addEventListener('visibilitychange', run, { signal });
  still.addEventListener('change', run, { signal });
  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault(); // otherwise the browser never restores it
    run();
  }, { signal });
  canvas.addEventListener('webglcontextrestored', () => {
    if (setup()) run();
  }, { signal });
  run();

  return {
    /** Redraw the still composition after the depth has moved on. */
    refresh() {
      if (still.matches && Math.abs(depth() - settled) > 0.05) run();
    },
    /** Stop for good. The context itself survives, so the same canvas can be used again. */
    destroy() {
      cancelAnimationFrame(frame);
      observer.disconnect();
      listeners.abort();
      for (const { id } of programs) gl.deleteProgram(id);
      gl.deleteBuffer(indices);
      gl.deleteVertexArray(vao);
      canvas.width = canvas.height = 1;
    },
  };
}
