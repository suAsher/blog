import { cssColour, MAX, shapeOf, swell, type Shape } from './shape';
import { DEPTH_FRAGMENT, DEPTH_VERTEX, FLOOR_FRAGMENT, FLOOR_VERTEX, SOLID_FRAGMENT, SOLID_VERTEX } from './shaders';

export interface Stage {
  show(shape: Shape): void;
  /** Raises one ring; -1 lets it down again. */
  lift(ring: number): void;
  /** The ring under a point of the window, or -1. */
  at(x: number, y: number): number;
  lean(x: number, y: number): void;
  turn(by: number): void;
}
/** Where the sculpture stands in the picture, as a share of its size. */
export interface Framing { x: number; y: number; distance: number }

const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const ease = (speed: number, time: number) => 1 - Math.exp(-speed * time);
const seconds = () => performance.now() / 1000;

/* Matrices in column order. */
type V3 = [number, number, number];
const less = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a: V3): V3 => { const size = Math.hypot(...a); return [a[0] / size, a[1] / size, a[2] / size]; };
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const times = (a: Float32Array, b: Float32Array) => {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) out[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return out;
};
const axes = (eye: V3, target: V3) => { const z = unit(less(eye, target)), x = unit(cross([0, 1, 0], z)); return { x, y: cross(z, x), z }; };
const look = (eye: V3, target: V3) => {
  const { x, y, z } = axes(eye, target);
  return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, eye), -dot(y, eye), -dot(z, eye), 1]);
};
const FIELD = Math.tan(0.31), NEAR = 0.1, FAR = 40;
const SUN = unit([-0.62, 0.78, 0.42]);
const SUN_VIEW = times(new Float32Array([1 / 1.75, 0, 0, 0, 0, 1 / 1.75, 0, 0, 0, 0, -2 / 7.9, 0, 0, 0, -8.1 / 7.9, 1]), look([SUN[0] * 4, SUN[1] * 4, SUN[2] * 4], [0, 0.1, 0]));

function program(gl: WebGL2RenderingContext, vertex: string, fragment: string) {
  const made = gl.createProgram()!;
  for (const [kind, text] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(kind)!;
    gl.shaderSource(shader, `#version 300 es\nprecision highp float;${text}`);
    gl.compileShader(shader);
    gl.attachShader(made, shader);
  }
  gl.linkProgram(made);
  if (!gl.getProgramParameter(made, gl.LINK_STATUS)) throw new Error('The drawing is not available here.');
  const at: Record<string, WebGLUniformLocation | null> = {};
  for (let index = 0; index < gl.getProgramParameter(made, gl.ACTIVE_UNIFORMS); index++) {
    const { name } = gl.getActiveUniform(made, index)!;
    at[name.replace('[0]', '')] = gl.getUniformLocation(made, name);
  }
  return { made, at };
}

/** Draws on the canvas for as long as it is in sight. `flat` looks straight
 * down on low rings, the plan of a category; otherwise the sculpture stands. */
export function createStage(canvas: HTMLCanvasElement, first: Shape, flat: boolean, framing: () => Framing): Stage {
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' });
  if (!gl) return drawPlan(canvas, first, framing, flat);
  let solid: ReturnType<typeof program>, depth: typeof solid, floor: typeof solid;
  try {
    solid = program(gl, SOLID_VERTEX, SOLID_FRAGMENT); depth = program(gl, DEPTH_VERTEX, DEPTH_FRAGMENT); floor = program(gl, FLOOR_VERTEX, FLOOR_FRAGMENT);
  } catch { return drawPlan(canvas, first, framing, flat, true); }
  const phone = matchMedia('(max-width: 860px)').matches;

  // One strip for each side of each ring; the shader bends them into place.
  const TURN = phone ? 112 : 168, points: number[] = [], faces: number[] = [];
  for (let ring = 0; ring < MAX; ring++) for (let side = 0; side < 10; side += 2) {
    const base = points.length / 3;
    for (let step = 0; step <= TURN; step++) points.push(ring, step / TURN * Math.PI * 2, side, ring, step / TURN * Math.PI * 2, side + 1);
    for (let step = 0; step < TURN; step++) { const q = base + step * 2; faces.push(q, q + 1, q + 2, q + 1, q + 3, q + 2); }
  }
  const attach = (made: WebGLProgram, name: string, size: number) => { const at = gl.getAttribLocation(made, name); gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, size, gl.FLOAT, false, 0, 0); };
  const bodyArray = gl.createVertexArray(), floorArray = gl.createVertexArray();
  gl.bindVertexArray(bodyArray);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(points), gl.STATIC_DRAW);
  gl.bindAttribLocation(solid.made, 0, 'v'); gl.bindAttribLocation(depth.made, 0, 'v'); gl.linkProgram(solid.made); gl.linkProgram(depth.made);
  for (const one of [solid, depth]) for (const name of Object.keys(one.at)) one.at[name] = gl.getUniformLocation(one.made, name);
  attach(solid.made, 'v', 3);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(faces), gl.STATIC_DRAW);
  gl.bindVertexArray(floorArray);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  attach(floor.made, 'q', 2);

  const SHADOW = phone ? 1024 : 2048, shadow = gl.createTexture(), target = gl.createFramebuffer();
  gl.bindTexture(gl.TEXTURE_2D, shadow); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, SHADOW, SHADOW);
  for (const [key, value] of [[gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE], [gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, key, value);
  gl.bindFramebuffer(gl.FRAMEBUFFER, target); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, shadow, 0); gl.drawBuffers([gl.NONE]);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.enable(gl.DEPTH_TEST);

  // Every number eases towards the category that was asked for.
  let goal = first, since = seconds();
  const radius = new Float32Array(MAX + 1), height = new Float32Array(MAX + 1), speed = new Float32Array(MAX + 1), glow = new Float32Array(MAX + 1), colours = new Float32Array((MAX + 1) * 3);
  const wave = Float32Array.from(first.wave), tone = Float32Array.from(first.tone);
  radius[0] = -0.004;
  first.radius.forEach((value, index) => { radius[index + 1] = value; colours.set(first.colour[index], (index + 1) * 3); });
  let lost = false, plan: Stage | undefined;
  let raised = -1, yaw = 0.5, drift = 0, leanX = 0, leanY = 0, nowX = 0, nowY = 0;
  let view = new Float32Array(16), eye: V3 = [0, 1, 0], frame: Framing = framing(), basis = axes([0, 1, 0.01], [0, 0, 0]);

  function step(time: number, now: number) {
    const calm = still(), age = now - since;
    for (let index = 0; index < MAX; index++) {
      const at = index + 1, begun = calm || age > index * (goal.count > 20 ? 0.012 : 0.045), blend = calm ? 1 : ease(6, time);
      if (begun) {
        radius[at] += (goal.radius[index] - radius[at]) * blend;
        for (let part = 0; part < 3; part++) colours[at * 3 + part] += (goal.colour[index][part] - colours[at * 3 + part]) * blend;
      }
      const here = index < goal.count;
      let want = begun ? goal.height[index] * (flat ? 0.2 : 1) : 0;
      if (here) want = Math.max(0.012, want + (calm || flat ? 0 : Math.sin(now * 1.25 - index * 0.42) * 0.022) + (index === raised ? (flat ? 0.13 : 0.16) : 0));
      if (calm) height[at] = want;
      else { speed[at] += ((want - height[at]) * 95 - speed[at] * 13) * time; height[at] = Math.max(0, height[at] + speed[at] * time); }
      glow[at] += ((index === raised ? 0.6 : 0) - glow[at]) * (calm ? 1 : ease(12, time));
    }
    for (let part = 0; part < 8; part++) wave[part] += (goal.wave[part] - wave[part]) * (calm ? 1 : ease(4, time));
    for (let part = 0; part < 3; part++) tone[part] += (goal.tone[part] - tone[part]) * (calm ? 1 : ease(4, time));
    nowX += (leanX - nowX) * ease(4, time); nowY += (leanY - nowY) * ease(4, time);
    if (!calm) yaw += time * (flat ? 0.035 : 0.13);
    yaw += drift; drift *= Math.exp(-time * 4);
  }
  function aim() {
    frame = framing();
    const pitch = flat ? 1.5 : 0.66 + nowY * 0.16, turn = yaw + (flat ? 0 : nowX * 0.35), far = frame.distance;
    eye = [Math.cos(turn) * Math.cos(pitch) * far, Math.sin(pitch) * far + 0.05, Math.sin(turn) * Math.cos(pitch) * far];
    const middle: V3 = [0, flat ? 0 : 0.12, 0], wide = canvas.width / canvas.height;
    basis = axes(eye, middle);
    view = times(new Float32Array([1 / FIELD / wide, 0, 0, 0, 0, 1 / FIELD, 0, 0, -frame.x, -frame.y, (FAR + NEAR) / (NEAR - FAR), -1, 0, 0, 2 * FAR * NEAR / (NEAR - FAR), 0]), look(eye, middle));
  }
  // Sharp to begin with. A machine that cannot keep up gets fewer pixels, then
  // no shadows, and one that has no use of its graphics card the flat drawing.
  let detail = Math.min(devicePixelRatio || 1, 2), shadows = true, begun = 0, frames = 0, warm = false;
  function giveUp() {
    if (lost) return;
    lost = true;
    plan = drawPlan(canvas, goal, framing, flat, true);
  }
  function judge(now: number, gap: number) {
    // A long pause is a covered window, not a slow machine.
    if (gap > 0.7) { begun = 0; return; }
    frames++;
    if (!begun) { begun = now; frames = 0; return; }
    const passed = now - begun;
    if (passed < (warm ? 1 : 0.6)) return;
    const rate = frames / passed;
    begun = now; frames = 0;
    // The first moments also hold the preparation of the drawing itself.
    if (!warm) { warm = true; return; }
    if (rate >= 26) return;
    if (rate < 9) { giveUp(); return; }
    if (detail > 1.25) detail = 1.25; else if (detail > 0.9) detail = 0.85; else shadows = false;
  }
  function draw(now: number) {
    const wide = Math.max(1, Math.round(canvas.clientWidth * detail)), high = Math.max(1, Math.round(canvas.clientHeight * detail));
    if (canvas.width !== wide || canvas.height !== high) { canvas.width = wide; canvas.height = high; }
    aim();
    const rings = new Float32Array((MAX + 1) * 4);
    let last = goal.count;
    for (let index = 0; index <= MAX; index++) { rings.set([radius[index], height[index], glow[index]], index * 4); if (height[index] > 0.004) last = Math.max(last, index); }
    const amount = TURN * 30 * last;
    gl!.bindVertexArray(bodyArray);
    if (shadows) {
      gl!.bindFramebuffer(gl!.FRAMEBUFFER, target); gl!.viewport(0, 0, SHADOW, SHADOW); gl!.clear(gl!.DEPTH_BUFFER_BIT); gl!.useProgram(depth.made);
      gl!.uniform4fv(depth.at.ring, rings); gl!.uniform1fv(depth.at.wave, wave); gl!.uniformMatrix4fv(depth.at.sunView, false, SUN_VIEW);
      gl!.drawElements(gl!.TRIANGLES, amount, gl!.UNSIGNED_INT, 0);
    }
    gl!.bindFramebuffer(gl!.FRAMEBUFFER, null); gl!.viewport(0, 0, wide, high); gl!.clear(gl!.COLOR_BUFFER_BIT | gl!.DEPTH_BUFFER_BIT);
    for (const one of [floor, solid]) {
      gl!.useProgram(one.made);
      gl!.uniformMatrix4fv(one.at.view, false, view); gl!.uniformMatrix4fv(one.at.sunView, false, SUN_VIEW);
      gl!.uniform3fv(one.at.eye, eye); gl!.uniform3fv(one.at.sun, SUN); gl!.uniform3fv(one.at.tone, tone);
      gl!.uniform1i(one.at.map, 0); gl!.uniform1f(one.at.texel, shadows ? 1 / SHADOW : 0); gl!.uniform1fv(one.at.wave, wave);
      if (one === floor) { gl!.uniform1f(one.at.time, still() ? 2 : now); gl!.bindVertexArray(floorArray); gl!.drawArrays(gl!.TRIANGLE_STRIP, 0, 4); }
      else { gl!.uniform4fv(one.at.ring, rings); gl!.uniform3fv(one.at.shade, colours); gl!.bindVertexArray(bodyArray); gl!.drawElements(gl!.TRIANGLES, amount, gl!.UNSIGNED_INT, 0); }
    }
  }

  let inSight = false, running = 0, before = 0;
  const tick = () => {
    running = 0;
    if (!inSight || document.hidden || lost) return;
    const now = seconds(), time = Math.min(0.033, Math.max(0.001, now - before));
    if (!still()) judge(now, before ? now - before : 0);
    before = now;
    if (lost) return;
    step(time, now); draw(now);
    canvas.dataset.ready = '';
    if (!still()) running = requestAnimationFrame(tick);
  };
  const wake = () => { if (!running) { before = 0; begun = 0; running = requestAnimationFrame(tick); } };
  new IntersectionObserver(([entry]) => { inSight = entry.isIntersecting; if (inSight) wake(); }).observe(canvas);
  document.addEventListener('visibilitychange', wake);
  new ResizeObserver(wake).observe(canvas);
  canvas.addEventListener('webglcontextlost', giveUp);

  return {
    show(shape) { if (plan) { plan.show(shape); return; } if (shape === goal) return; goal = shape; since = seconds(); raised = -1; wake(); },
    lift(ring) { if (plan) plan.lift(ring); else if (ring !== raised) { raised = ring; wake(); } },
    lean(x, y) { leanX = x; leanY = y; },
    turn(by) { drift += by; wake(); },
    at(x, y) {
      if (plan) return plan.at(x, y);
      const box = canvas.getBoundingClientRect(), wide = box.width / box.height;
      const across = ((x - box.left) / box.width * 2 - 1 - frame.x) * FIELD * wide, up = (1 - (y - box.top) / box.height * 2 - frame.y) * FIELD;
      const ray = unit([0, 1, 2].map((part) => basis.x[part] * across + basis.y[part] * up - basis.z[part]) as V3);
      for (let way = frame.distance - 1.6; way < frame.distance + 2.4; way += 0.012) {
        const px = eye[0] + ray[0] * way, py = eye[1] + ray[1] * way, pz = eye[2] + ray[2] * way;
        if (py < 0) return -1;
        const out = Math.hypot(px, pz) / swell(wave, Math.atan2(pz, px));
        for (let index = 0; index < goal.count; index++) if (out < radius[index + 1]) { if (out >= radius[index] && py <= height[index + 1]) return index; break; }
      }
      return -1;
    },
  };
}

/** Without WebGL the same rings are drawn flat. Nothing moves, nothing is missing. */
function drawPlan(canvas: HTMLCanvasElement, first: Shape, framing: () => Framing, flat: boolean, spent = false): Stage {
  let surface = canvas;
  // A canvas that has given out a WebGL context gives out no other.
  if (spent) { surface = canvas.cloneNode() as HTMLCanvasElement; canvas.replaceWith(surface); }
  const pen = surface.getContext('2d');
  let shape = first, raised = -1, size = 1, midX = 0, midY = 0;
  const paint = () => {
    if (!pen) return;
    const scale = Math.min(devicePixelRatio || 1, 2), wide = surface.clientWidth, high = surface.clientHeight, frame = framing();
    surface.width = Math.round(wide * scale); surface.height = Math.round(high * scale);
    pen.scale(scale, scale);
    midX = wide * (0.5 + frame.x / 2); midY = high * (0.5 - frame.y / 2); size = high / frame.distance / FIELD / 2 * (flat ? 1 : 0.68);
    pen.fillStyle = '#04060f'; pen.fillRect(0, 0, wide, high);
    for (let ring = shape.count - 1; ring >= 0; ring--) {
      pen.beginPath();
      for (let turn = 0; turn <= 120; turn++) { const angle = turn / 120 * Math.PI * 2, out = shape.radius[ring] * size * swell(shape.wave, angle); pen.lineTo(midX + Math.cos(angle) * out, midY + Math.sin(angle) * out); }
      pen.fillStyle = cssColour(shape.colour[ring], ring === raised ? 0.8 : 0); pen.fill();
    }
    surface.dataset.ready = '';
  };
  new ResizeObserver(paint).observe(surface);
  return {
    show(next) { shape = next; raised = -1; paint(); },
    lift(ring) { if (ring !== raised) { raised = ring; paint(); } },
    at(x, y) {
      const box = surface.getBoundingClientRect(), dx = x - box.left - midX, dy = y - box.top - midY, out = Math.hypot(dx, dy) / size / swell(shape.wave, Math.atan2(dy, dx));
      return out < shape.radius[shape.count - 1] ? shape.radius.findIndex((edge) => out < edge) : -1;
    },
    lean() { /* Nothing to lean. */ },
    turn() { /* Nothing to turn. */ },
  };
}
