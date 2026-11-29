// Real 3D dice: polyhedra tumbling with rigid-body physics (cannon-es), drawn with three.js, with shadows on the "table".
// The server decides every roll. To land on that result with honest-looking physics, each throw is simulated first
// (in a split second, off screen), we see which face ends up on top, number the faces so that face shows the server's
// value, then replay the recorded throw. Natural 20s and natural 1s get their own celebration / groan.
// Loaded only when the first roll happens, so pages that never roll don't download it.
import * as THREE from "three";
import * as CANNON from "cannon-es";
import { clack, tones, type DieStyle, type RollEvent, DICE_STYLES } from "./DiceTray";

type V3 = [number, number, number];
const STEP = 1 / 60;
const MAX_FRAMES = 60 * 5;
const PHI = (1 + Math.sqrt(5)) / 2;

// ---------- shapes ----------

function rawVerts(sides: number): V3[] {
  switch (sides) {
    case 4: return [[1, 1, 1], [-1, -1, 1], [-1, 1, -1], [1, -1, -1]];
    case 6: { const v: V3[] = []; for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) v.push([x, y, z]); return v; }
    case 8: return [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
    case 12: {
      const v: V3[] = [], p = PHI, q = 1 / PHI;
      for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) v.push([x, y, z]);
      for (const a of [-1, 1]) for (const b of [-1, 1]) { v.push([0, a * q, b * p]); v.push([a * q, b * p, 0]); v.push([a * p, 0, b * q]); }
      return v;
    }
    case 20: {
      const v: V3[] = [];
      for (const a of [-1, 1]) for (const b of [-1, 1]) { v.push([0, a, b * PHI]); v.push([a, b * PHI, 0]); v.push([a * PHI, 0, b]); }
      return v;
    }
    default: {
      // d10 / d100: pentagonal trapezohedron (kite faces). h is chosen so each kite is flat.
      const a = 0.1, c = Math.cos(Math.PI / 5), h = (a * (1 + c)) / (1 - c);
      const v: V3[] = [[0, h, 0], [0, -h, 0]];
      for (let i = 0; i < 10; i++) { const t = (i * Math.PI) / 5; v.push([Math.cos(t), i % 2 ? -a : a, Math.sin(t)]); }
      return v;
    }
  }
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V3): V3 => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/** Faces of a convex solid, each an outward, counter-clockwise list of vertex indices (starting at its "top" corner). */
function hullFaces(v: V3[]): number[][] {
  const faces: number[][] = [];
  const seen = new Set<string>();
  const eps = 1e-6;
  for (let i = 0; i < v.length; i++) for (let j = i + 1; j < v.length; j++) for (let k = j + 1; k < v.length; k++) {
    let n = cross(sub(v[j], v[i]), sub(v[k], v[i]));
    if (Math.hypot(...n) < 1e-9) continue;
    n = norm(n);
    let d = dot(n, v[i]), pos = 0, neg = 0;
    for (const p of v) { const s = dot(n, p) - d; if (s > eps) pos++; else if (s < -eps) neg++; }
    if (pos && neg) continue;
    if (pos) { n = [-n[0], -n[1], -n[2]]; d = -d; }
    const on = v.map((p, m) => (Math.abs(dot(n, p) - d) < eps ? m : -1)).filter((m) => m >= 0);
    const key = on.join(",");
    if (seen.has(key)) continue;
    seen.add(key);
    const c = on.reduce<V3>((s, m) => [s[0] + v[m][0] / on.length, s[1] + v[m][1] / on.length, s[2] + v[m][2] / on.length], [0, 0, 0]);
    const u = norm(sub(v[on[0]], c)), w = cross(n, u);
    on.sort((a, b) => Math.atan2(dot(sub(v[a], c), w), dot(sub(v[a], c), u)) - Math.atan2(dot(sub(v[b], c), w), dot(sub(v[b], c), u)));
    // start at the corner farthest from the middle (the tip of a d10's kite), so every face's picture lines up
    let far = 0, best = -1;
    on.forEach((m, idx) => { const r = Math.hypot(...sub(v[m], c)); if (r > best + 1e-6) { best = r; far = idx; } });
    faces.push([...on.slice(far), ...on.slice(0, far)]);
  }
  return faces;
}

interface Shape { sides: number; verts: V3[]; faces: number[][]; normals: V3[]; uv: [number, number][]; geometry: THREE.BufferGeometry }
const SCALE: Record<number, number> = { 4: 1.55, 6: 1.2, 8: 1.4, 10: 1.35, 12: 1.45, 20: 1.5 };
const shapes = new Map<number, Shape>();

function shapeFor(sidesIn: number): Shape {
  const sides = sidesIn === 100 ? 10 : sidesIn;
  const hit = shapes.get(sides);
  if (hit) return hit;
  const raw = rawVerts(sides);
  const r = Math.max(...raw.map((p) => Math.hypot(...p)));
  const s = (SCALE[sides] ?? 1) / r;
  const verts = raw.map((p) => [p[0] * s, p[1] * s, p[2] * s] as V3);
  const faces = hullFaces(verts);
  const normals = faces.map((f) => norm(cross(sub(verts[f[1]], verts[f[0]]), sub(verts[f[2]], verts[f[0]]))));
  // The same picture is used for every face: the face's corners laid flat, its first corner at the top
  const f0 = faces[0], c0 = f0.reduce<V3>((a, m) => [a[0] + verts[m][0] / f0.length, a[1] + verts[m][1] / f0.length, a[2] + verts[m][2] / f0.length], [0, 0, 0]);
  const up = norm(sub(verts[f0[0]], c0)), right = cross(up, normals[0]);
  const flat = f0.map((m) => [dot(sub(verts[m], c0), right), dot(sub(verts[m], c0), up)] as [number, number]);
  const span = Math.max(...flat.map(([x, y]) => Math.hypot(x, y)));
  const uv = flat.map(([x, y]) => [0.5 + (x / span) * 0.46, 0.5 + (y / span) * 0.46] as [number, number]);
  // Each face is a fan of triangles with its own material slot
  const pos: number[] = [], uvs: number[] = [], nrm: number[] = [];
  const g = new THREE.BufferGeometry();
  let start = 0;
  faces.forEach((f, fi) => {
    for (let k = 1; k < f.length - 1; k++) {
      for (const idx of [0, k, k + 1]) {
        pos.push(...verts[f[idx]]); nrm.push(...normals[fi]);
        uvs.push(...(uv[idx] ?? [0.5, 0.5]));
      }
    }
    const count = (f.length - 2) * 3;
    g.addGroup(start, count, fi);
    start += count;
  });
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  const shape = { sides, verts, faces, normals, uv, geometry: g };
  shapes.set(sides, shape);
  return shape;
}

// ---------- face pictures ----------

const textures = new Map<string, THREE.Texture>();
function faceTexture(style: DieStyle, shape: Shape, label: string, corners?: string[]) {
  const key = `${style.label}|${shape.sides}|${label}|${corners?.join(",") ?? ""}`;
  const hit = textures.get(key);
  if (hit) return hit;
  const S = 256;
  const cv = document.createElement("canvas");
  cv.width = cv.height = S;
  const ctx = cv.getContext("2d")!;
  const grad = ctx.createLinearGradient(0, 0, S, S);
  grad.addColorStop(0, style.a); grad.addColorStop(1, style.b);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, S, S);
  if (style.sparkle) {
    for (let i = 0; i < 40; i++) {
      ctx.fillStyle = `rgba(255,255,255,${0.3 + Math.random() * 0.7})`;
      const r = Math.random() * 2.2;
      ctx.beginPath(); ctx.arc(Math.random() * S, Math.random() * S, r, 0, Math.PI * 2); ctx.fill();
    }
  }
  // the face's outline, like a bevelled edge
  const pts = shape.uv.map(([x, y]) => [x * S, (1 - y) * S]);
  ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath();
  ctx.lineWidth = S * 0.035; ctx.strokeStyle = style.edge; ctx.stroke();
  ctx.fillStyle = style.text;
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.shadowColor = "rgba(0,0,0,0.45)"; ctx.shadowBlur = 4; ctx.shadowOffsetY = 2;
  const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length, cy = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  if (corners) {
    // d4: a number by each corner; the one at the top corner is the roll
    ctx.font = `bold ${S * 0.17}px Georgia, serif`;
    pts.forEach(([x, y], i) => {
      ctx.save();
      ctx.translate(cx + (x - cx) * 0.58, cy + (y - cy) * 0.58);
      ctx.rotate(Math.atan2(y - cy, x - cx) + Math.PI / 2);
      ctx.fillText(corners[i], 0, 0);
      ctx.restore();
    });
  } else {
    const small = shape.sides === 20 || shape.sides === 8 || shape.sides === 4;
    const len = label.length;
    ctx.font = `bold ${S * (len > 2 ? 0.2 : len > 1 ? (small ? 0.22 : 0.3) : small ? 0.27 : 0.36)}px Georgia, serif`;
    const ty = cy + (shape.sides === 10 ? S * 0.04 : shape.uv.length === 3 ? S * 0.05 : 0);
    ctx.fillText(label, cx, ty);
    if (label === "6" || label === "9") ctx.fillRect(cx - S * 0.06, ty + S * 0.12, S * 0.12, S * 0.02);
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  textures.set(key, t);
  return t;
}

function materialFor(style: DieStyle, tex: THREE.Texture) {
  const metal = style.label.includes("gold") ? 0.55 : 0.05;
  return new THREE.MeshStandardMaterial({
    map: tex, roughness: style.label.includes("Frost") ? 0.15 : style.label === "Oak" ? 0.8 : 0.35, metalness: metal,
    transparent: true, opacity: style.alpha ?? 1, emissive: new THREE.Color(0x000000),
  });
}

/** Labels for a die's faces so that face `top` shows `value` (the other numbers spread over the rest). */
export function _labelFaces(sides: number, count: number, top: number, value: number) { return labelFaces(sides, count, top, value); }
function labelFaces(sides: number, count: number, top: number, value: number): string[] {
  const all = sides === 100 ? Array.from({ length: 10 }, (_, i) => String(i * 10 || "00")) : sides === 10 ? Array.from({ length: 10 }, (_, i) => String(i + 1)) : Array.from({ length: count }, (_, i) => String(i + 1));
  const want = String(value);
  const rest = all.filter((x) => x !== want);
  // shuffle the rest so faces don't look the same every throw
  for (let i = rest.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [rest[i], rest[j]] = [rest[j], rest[i]]; }
  return Array.from({ length: count }, (_, i) => (i === top ? want : rest.pop() ?? "?"));
}

// ---------- scene ----------

interface DieRun { sides: number; value: number; kept: boolean; mesh: THREE.Mesh; mats: THREE.MeshStandardMaterial[]; frames: Float32Array; base: number }
interface Throw {
  dice: DieRun[]; frames: number; start: number; settledAt: number | null; impacts: { frame: number; strength: number }[]; nextImpact: number;
  who: string; banner: string; total: string; crit?: string; effect?: "nat20" | "nat1"; critDie?: DieRun; light?: THREE.PointLight;
}
interface Particle { x: number; y: number; vx: number; vy: number; life: number; max: number; color: string; size: number; kind: "spark" | "smoke" | "flame" | "ember"; seed?: number }

let renderer: THREE.WebGLRenderer | null = null;
let scene: THREE.Scene, camera: THREE.PerspectiveCamera, overlay: HTMLCanvasElement, octx: CanvasRenderingContext2D;
let bounds = { x: 10, zNear: 6, zFar: -6 };
const throws: Throw[] = [];
let particles: Particle[] = [];
let shake = 0, flash: { color: string; until: number; start: number } | null = null;
let raf = 0;
const CAM_BASE = new THREE.Vector3(0, 30, 14);
const CAM = CAM_BASE.clone();

function setup(): boolean {
  if (renderer) return true;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  } catch { return false; }
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const cv = renderer.domElement;
  Object.assign(cv.style, { position: "fixed", inset: "0", width: "100vw", height: "100vh", pointerEvents: "none", zIndex: "120", display: "none" });
  document.body.appendChild(cv);
  overlay = document.createElement("canvas");
  Object.assign(overlay.style, { position: "fixed", inset: "0", width: "100vw", height: "100vh", pointerEvents: "none", zIndex: "121", display: "none" });
  document.body.appendChild(overlay);
  octx = overlay.getContext("2d")!;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(38, 1, 0.1, 200);
  scene.add(new THREE.HemisphereLight(0xfff4e0, 0x3a2a1a, 1.4));
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.position.set(-8, 30, 12);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -30, right: 30, top: 30, bottom: -30, near: 1, far: 80 });
  scene.add(sun);
  // an invisible table that only shows the dice's shadows
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.ShadowMaterial({ opacity: 0.35 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);
  resize();
  window.addEventListener("resize", resize);
  return true;
}

function resize() {
  if (!renderer) return;
  const W = innerWidth, H = innerHeight;
  renderer.setSize(W, H, false);
  camera.aspect = W / H;
  // on a tall, narrow screen (a phone held upright) pull the camera back so the dice aren't huge and the table is wide enough
  CAM.copy(CAM_BASE).multiplyScalar(Math.max(1, Math.sqrt(1.6 / camera.aspect)));
  camera.position.copy(CAM);
  camera.lookAt(0, 0, 1);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
  const dpr = window.devicePixelRatio || 1;
  overlay.width = W * dpr; overlay.height = H * dpr;
  octx.setTransform(dpr, 0, 0, dpr, 0, 0);
  // where the screen's edges meet the table: dice bounce off those walls
  const hit = (x: number, y: number) => {
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(x, y), camera);
    const t = -ray.ray.origin.y / ray.ray.direction.y;
    return ray.ray.origin.clone().add(ray.ray.direction.clone().multiplyScalar(t));
  };
  const nearEdge = hit(1, -0.82), farEdge = hit(0, 0.55);
  const b = { x: Math.max(4, Math.abs(nearEdge.x) * 0.9), zNear: nearEdge.z * 0.92, zFar: farEdge.z };
  // if the measurement ever comes out odd, use a sensible table size rather than losing the dice
  bounds = Number.isFinite(b.x) && b.zNear > b.zFar + 4 && b.x < 60 ? b : { x: 10 * Math.max(1, camera.aspect / 1.6), zNear: 7, zFar: -6 };
}

const toScreen = (p: THREE.Vector3) => { const v = p.clone().project(camera); return { x: (v.x + 1) / 2 * innerWidth, y: (1 - v.y) / 2 * innerHeight }; };

// ---------- throwing ----------

function simulate(dice: { sides: number; value: number; kept: boolean }[], size: number) {
  const world = new CANNON.World({ gravity: new CANNON.Vec3(0, -70, 0) });
  world.allowSleep = true;
  const diceMat = new CANNON.Material("dice"), tableMat = new CANNON.Material("table"), wallMat = new CANNON.Material("wall");
  world.addContactMaterial(new CANNON.ContactMaterial(diceMat, tableMat, { friction: 0.35, restitution: 0.4 }));
  world.addContactMaterial(new CANNON.ContactMaterial(diceMat, wallMat, { friction: 0.1, restitution: 0.65 }));
  world.addContactMaterial(new CANNON.ContactMaterial(diceMat, diceMat, { friction: 0.2, restitution: 0.5 }));
  const plane = (pos: CANNON.Vec3, axis: CANNON.Vec3, angle: number, mat: CANNON.Material) => {
    const b = new CANNON.Body({ mass: 0, material: mat, shape: new CANNON.Plane() });
    b.position.copy(pos); b.quaternion.setFromAxisAngle(axis, angle); world.addBody(b);
  };
  plane(new CANNON.Vec3(0, 0, 0), new CANNON.Vec3(1, 0, 0), -Math.PI / 2, tableMat);
  plane(new CANNON.Vec3(-bounds.x, 0, 0), new CANNON.Vec3(0, 1, 0), Math.PI / 2, wallMat);
  plane(new CANNON.Vec3(bounds.x, 0, 0), new CANNON.Vec3(0, 1, 0), -Math.PI / 2, wallMat);
  plane(new CANNON.Vec3(0, 0, bounds.zFar), new CANNON.Vec3(0, 1, 0), 0, wallMat);
  plane(new CANNON.Vec3(0, 0, bounds.zNear), new CANNON.Vec3(0, 1, 0), Math.PI, wallMat);

  const fromLeft = Math.random() < 0.5, dir = fromLeft ? 1 : -1;
  const impacts: { frame: number; strength: number }[] = [];
  let frame = 0;
  const bodies = dice.map((d, i) => {
    const shape = shapeFor(d.sides);
    // a scaled copy of the shape for this throw's die size
    const verts = shape.verts.map((p) => new CANNON.Vec3(p[0] * size, p[1] * size, p[2] * size));
    const b = new CANNON.Body({
      mass: 1, material: diceMat, shape: new CANNON.ConvexPolyhedron({ vertices: verts, faces: shape.faces }),
      linearDamping: 0.08, angularDamping: 0.12, sleepSpeedLimit: 0.35, sleepTimeLimit: 0.25, allowSleep: true,
    });
    const spread = Math.min(1, dice.length / 6);
    b.position.set(-dir * (bounds.x - 1.5 - (i % 3) * 1.2), 3 + Math.random() * 3 + Math.floor(i / 3) * 1.6, (Math.random() - 0.5) * (bounds.zNear - bounds.zFar) * (0.3 + spread * 0.4));
    b.velocity.set(dir * (22 + Math.random() * 14), 4 + Math.random() * 8, (Math.random() - 0.5) * 14);
    b.angularVelocity.set((Math.random() - 0.5) * 30, (Math.random() - 0.5) * 30, (Math.random() - 0.5) * 30);
    b.quaternion.setFromEuler(Math.random() * 6.3, Math.random() * 6.3, Math.random() * 6.3);
    b.addEventListener("collide", (e: { contact: CANNON.ContactEquation }) => {
      const v = Math.abs(e.contact.getImpactVelocityAlongNormal());
      if (v > 3 && (!impacts.length || impacts[impacts.length - 1].frame !== frame)) impacts.push({ frame, strength: Math.min(1, v / 25) });
    });
    world.addBody(b);
    return b;
  });
  const rec = bodies.map(() => new Float32Array(MAX_FRAMES * 7));
  let quiet = 0;
  for (frame = 0; frame < MAX_FRAMES; frame++) {
    world.step(STEP);
    bodies.forEach((b, i) => {
      const o = frame * 7;
      rec[i].set([b.position.x, b.position.y, b.position.z, b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w], o);
    });
    // a die that has escaped over a wall is put back on the table
    for (const b of bodies) if (Math.abs(b.position.x) > bounds.x + 3 || b.position.z > bounds.zNear + 3 || b.position.z < bounds.zFar - 3 || b.position.y < -2) { b.position.set(0, 4, 0); b.velocity.set(0, 0, 0); }
    if (frame > 40 && bodies.every((b) => b.sleepState === CANNON.Body.SLEEPING || (b.velocity.length() < 0.15 && b.angularVelocity.length() < 0.25))) { if (++quiet > 8) break; } else quiet = 0;
  }
  const frames = Math.min(frame + 1, MAX_FRAMES);
  // Which face (or, on a d4, which corner) ended up facing the viewer. The camera looks down at a slant, so on dice
  // with many faces (a d20) the face pointing straight up isn't always the one you see best; use the one facing the camera.
  const tops = bodies.map((b, i) => {
    const shape = shapeFor(dice[i].sides);
    const q = new THREE.Quaternion(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w);
    const view = CAM.clone().sub(new THREE.Vector3(b.position.x, b.position.y, b.position.z)).normalize();
    if (shape.sides === 4) {
      // a d4 is read from the corner pointing up
      let best = 0, by = -Infinity;
      shape.verts.forEach((p, k) => { const y = new THREE.Vector3(...p).applyQuaternion(q).y; if (y > by) { by = y; best = k; } });
      return best;
    }
    let best = 0, bd = -Infinity;
    shape.normals.forEach((n, k) => { const d = new THREE.Vector3(...n).applyQuaternion(q).dot(view); if (d > bd) { bd = d; best = k; } });
    return best;
  });
  return { rec, frames, tops, impacts };
}

export function roll3d(e: RollEvent): boolean {
  const { name, body } = e;
  if (!body.dice?.length) return true;
  if (!setup()) return false;
  const n = body.dice.length;
  const size = n > 12 ? 0.62 : n > 6 ? 0.78 : n > 3 ? 0.9 : 1;
  const style = DICE_STYLES[body.style ?? "ruby"] ?? DICE_STYLES.ruby;
  const sim = simulate(body.dice, size);
  const dice: DieRun[] = body.dice.map((d, i) => {
    const shape = shapeFor(d.sides);
    let mats: THREE.MeshStandardMaterial[];
    if (shape.sides === 4) {
      const corner = labelFaces(4, 4, sim.tops[i], d.value);
      mats = shape.faces.map((f) => materialFor(style, faceTexture(style, shape, "", f.map((m) => corner[m]))));
    } else {
      const labels = labelFaces(d.sides, shape.faces.length, sim.tops[i], d.value);
      mats = shape.faces.map((_, fi) => materialFor(style, faceTexture(style, shape, labels[fi])));
    }
    const mesh = new THREE.Mesh(shape.geometry, mats);
    mesh.scale.setScalar(size);
    mesh.castShadow = true;
    scene.add(mesh);
    return { ...d, mesh, mats, frames: sim.rec[i], base: style.alpha ?? 1 };
  });
  const d20s = dice.filter((d) => d.sides === 20 && d.kept);
  const effect = body.crit === "success" && d20s.some((d) => d.value === 20) ? "nat20" : body.crit === "fail" && d20s.some((d) => d.value === 1) ? "nat1" : undefined;
  throws.push({
    dice, frames: sim.frames, start: performance.now(), settledAt: null, impacts: sim.impacts, nextImpact: 0,
    who: name, banner: body.label || body.expression, total: String(body.total), crit: body.crit, effect,
    critDie: effect ? d20s.find((d) => d.value === (effect === "nat20" ? 20 : 1)) : undefined,
  });
  renderer!.domElement.style.display = "block";
  overlay.style.display = "block";
  if (!raf) raf = requestAnimationFrame(tick);
  return true;
}

// ---------- natural 20 / natural 1 ----------

function celebrate(t: Throw, now: number) {
  const die = t.critDie ?? t.dice[0];
  const at = toScreen(die.mesh.position);
  if (t.effect === "nat20") {
    for (let i = 0; i < 90; i++) {
      const a = Math.random() * Math.PI * 2, sp = 180 + Math.random() * 520;
      particles.push({ x: at.x, y: at.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 200, life: 0, max: 0.9 + Math.random() * 0.8, color: ["#ffe28a", "#ffd24a", "#fff6d0", "#8fe07a"][i % 4], size: 2 + Math.random() * 3.5, kind: "spark" });
    }
    flash = { color: "255,214,90", start: now, until: now + 500 };
    const light = new THREE.PointLight(0xffd25a, 0, 18);
    light.position.copy(die.mesh.position).add(new THREE.Vector3(0, 2.5, 0));
    scene.add(light);
    t.light = light;
    tones([[523, 0, 0.12], [659, 0.1, 0.12], [784, 0.2, 0.12], [1047, 0.3, 0.5], [784, 0.3, 0.5], [1319, 0.42, 0.6]], "triangle", 0.18);
  } else {
    shake = 0.45;
    for (let i = 0; i < 26; i++) particles.push({ x: at.x + (Math.random() - 0.5) * 40, y: at.y, vx: (Math.random() - 0.5) * 60, vy: -40 - Math.random() * 60, life: 0, max: 1.4 + Math.random(), color: "120,110,100", size: 10 + Math.random() * 14, kind: "smoke" });
    flash = { color: "200,30,20", start: now, until: now + 700 };
    tones([[392, 0, 0.3], [370, 0.32, 0.3], [349, 0.64, 0.3], [262, 0.96, 0.9]], "sawtooth", 0.08, true);
  }
}

// ---------- drawing ----------

const pos = new THREE.Vector3(), quat = new THREE.Quaternion();
let last = performance.now();
function tick(now: number) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  const W = innerWidth, H = innerHeight;
  // throws stay 2.4s after they land, then fade
  for (let i = throws.length - 1; i >= 0; i--) {
    const t = throws[i];
    if (t.settledAt && now - t.settledAt > 3000) {
      t.dice.forEach((d) => { scene.remove(d.mesh); d.mats.forEach((m) => m.dispose()); });
      if (t.light) scene.remove(t.light);
      throws.splice(i, 1);
    }
  }
  octx.clearRect(0, 0, W, H);
  for (const t of throws) {
    const f = Math.min(t.frames - 1, Math.floor((now - t.start) / (STEP * 1000)));
    for (const d of t.dice) {
      const o = f * 7;
      pos.set(d.frames[o], d.frames[o + 1], d.frames[o + 2]);
      quat.set(d.frames[o + 3], d.frames[o + 4], d.frames[o + 5], d.frames[o + 6]);
      d.mesh.position.copy(pos);
      d.mesh.quaternion.copy(quat);
    }
    while (t.nextImpact < t.impacts.length && t.impacts[t.nextImpact].frame <= f) { clack(t.impacts[t.nextImpact].strength); t.nextImpact++; }
    if (f >= t.frames - 1 && !t.settledAt) {
      t.settledAt = now;
      if (t.effect) celebrate(t, now);
    }
    const since = t.settledAt ? now - t.settledAt : 0;
    const fade = t.settledAt ? Math.max(0, 1 - Math.max(0, since - 2400) / 600) : 1;
    // once landed, dice that don't count (e.g. the lower die with advantage) fade back; then everything fades out
    if (t.settledAt) t.dice.forEach((d) => d.mats.forEach((m) => { m.opacity = d.base * (d.kept ? 1 : 0.35) * fade; }));
    // the crit die glows and pulses
    if (t.effect && t.critDie && t.settledAt) {
      const pulse = 0.5 + 0.5 * Math.sin(since / 110);
      const c = t.effect === "nat20" ? new THREE.Color(0xffc23a) : new THREE.Color(0xb01a10);
      t.critDie.mats.forEach((m) => m.emissive.copy(c).multiplyScalar((t.effect === "nat20" ? 0.55 : 0.4) * pulse * fade));
      if (t.light) t.light.intensity = 60 * pulse * fade;
    }
    // a natural 20 bursts into flame and keeps burning until it fades
    if (t.effect === "nat20" && t.critDie && t.settledAt && fade > 0.05) burn(t.critDie, dt, since, fade);
    if (t.settledAt) banners.push(() => drawBanner(t, since, fade));
  }
  // camera shake on a natural 1
  if (shake > 0) {
    shake = Math.max(0, shake - dt);
    const k = shake * 1.6;
    camera.position.set(CAM.x + (Math.random() - 0.5) * k, CAM.y, CAM.z + (Math.random() - 0.5) * k);
    camera.lookAt(0, 0, 1);
  } else if (!camera.position.equals(CAM)) { camera.position.copy(CAM); camera.lookAt(0, 0, 1); }
  // screen flash / red vignette
  if (flash && now < flash.until) {
    const k = 1 - (now - flash.start) / (flash.until - flash.start);
    const g = octx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.25, W / 2, H / 2, Math.max(W, H) * 0.75);
    g.addColorStop(0, `rgba(${flash.color},0)`);
    g.addColorStop(1, `rgba(${flash.color},${0.45 * k})`);
    octx.fillStyle = g; octx.fillRect(0, 0, W, H);
  }
  // sparks, smoke and fire
  particles = particles.filter((p) => (p.life += dt) < p.max);
  // fire glows: overlapping flames add up to white-hot in the middle
  octx.globalCompositeOperation = "lighter";
  for (const p of particles) {
    if (p.kind !== "flame" && p.kind !== "ember") continue;
    const life = p.life / p.max, k = 1 - life;
    p.x += (p.vx + Math.sin(p.life * 9 + (p.seed ?? 0)) * 38) * dt;
    p.y += p.vy * dt;
    p.vy *= Math.pow(0.6, dt);
    if (p.kind === "ember") {
      octx.globalAlpha = k;
      octx.fillStyle = life < 0.5 ? "#fff1b0" : "#ff8a2a";
      octx.beginPath(); octx.arc(p.x, p.y, p.size * (0.4 + k * 0.6), 0, Math.PI * 2); octx.fill();
      continue;
    }
    const r = p.size * (0.35 + k * 0.65);
    const core = life < 0.25 ? "255,244,190" : life < 0.55 ? "255,170,50" : "235,70,20";
    const g = octx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
    g.addColorStop(0, `rgba(${core},${0.55 * k})`);
    g.addColorStop(0.45, `rgba(255,110,20,${0.32 * k})`);
    g.addColorStop(1, "rgba(160,20,0,0)");
    octx.globalAlpha = 1;
    octx.fillStyle = g;
    // flames are taller than they are wide
    octx.save(); octx.translate(p.x, p.y); octx.scale(0.75, 1.25); octx.translate(-p.x, -p.y);
    octx.beginPath(); octx.arc(p.x, p.y, r, 0, Math.PI * 2); octx.fill();
    octx.restore();
  }
  octx.globalCompositeOperation = "source-over";
  for (const b of banners) b();
  banners.length = 0;
  for (const p of particles) {
    const k = 1 - p.life / p.max;
    if (p.kind === "flame" || p.kind === "ember") continue;
    if (p.kind === "spark") {
      p.vy += 700 * dt; p.vx *= 0.985; p.x += p.vx * dt; p.y += p.vy * dt;
      octx.fillStyle = p.color; octx.globalAlpha = k;
      octx.beginPath(); octx.arc(p.x, p.y, p.size * (0.5 + k * 0.5), 0, Math.PI * 2); octx.fill();
    } else {
      p.x += p.vx * dt; p.y += p.vy * dt; p.size += 18 * dt;
      octx.fillStyle = `rgba(${p.color},${0.35 * k})`; octx.globalAlpha = 1;
      octx.beginPath(); octx.arc(p.x, p.y, p.size, 0, Math.PI * 2); octx.fill();
    }
  }
  octx.globalAlpha = 1;
  renderer!.render(scene, camera);
  if (throws.length || particles.length) raf = requestAnimationFrame(tick);
  else { raf = 0; renderer!.domElement.style.display = "none"; overlay.style.display = "none"; }
}

const banners: (() => void)[] = [];
let flameDebt = 0;

/** Flames licking up around a die: a ring at its base plus tongues over the top, with embers floating off. */
function burn(die: DieRun, dt: number, since: number, fade: number) {
  const c = toScreen(die.mesh.position);
  const edge = toScreen(die.mesh.position.clone().add(new THREE.Vector3(1.5 * die.mesh.scale.x, 0, 0)));
  const r = Math.max(18, Math.abs(edge.x - c.x));
  // a big whoosh as it lands, then a steady burn
  const rate = (since < 350 ? 520 : 200) * fade * Math.min(1.6, r / 40);
  flameDebt += rate * dt;
  while (flameDebt >= 1) {
    flameDebt--;
    // flames ring the die (not on top of it), so the die and its 20 stay visible inside the fire
    const a = Math.random() * Math.PI * 2;
    const x = c.x + Math.cos(a) * r * (1.05 + Math.random() * 0.25);
    const y = c.y + Math.sin(a) * r * 0.55 + r * 0.25;
    particles.push({ x, y, vx: (x - c.x) * 0.15, vy: -(100 + Math.random() * 140) * (r / 40), life: 0, max: 0.4 + Math.random() * 0.4, color: "", size: r * (0.3 + Math.random() * 0.25), kind: "flame", seed: Math.random() * 6.3 });
    if (Math.random() < 0.06) particles.push({ x, y: y - r * 0.4, vx: (Math.random() - 0.5) * 50, vy: -(160 + Math.random() * 180), life: 0, max: 0.9 + Math.random() * 0.9, color: "", size: 1.6 + Math.random() * 2, kind: "ember", seed: Math.random() * 6.3 });
  }
}

function drawBanner(t: Throw, since: number, fade: number) {
  const W = innerWidth;
  const pts = t.dice.map((d) => toScreen(d.mesh.position));
  const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
  const cy = Math.min(...pts.map((p) => p.y)) - 46;
  octx.save();
  octx.globalAlpha = fade;
  const text = `${t.who}: ${t.banner}`;
  octx.font = "bold 16px Georgia, serif";
  const tw = Math.max(octx.measureText(text).width, 60);
  octx.font = "bold 34px Georgia, serif";
  const bw = Math.max(tw, octx.measureText(t.total).width) + 36;
  const bx = Math.max(10, Math.min(W - bw - 10, cx - bw / 2));
  const by = Math.max(80, cy - 64);
  octx.fillStyle = "rgba(17,14,11,0.92)";
  octx.strokeStyle = t.crit === "success" ? "#8fe07a" : t.crit === "fail" ? "#ff5a3c" : "#e3b866";
  octx.lineWidth = 2;
  octx.beginPath(); octx.roundRect(bx, by, bw, 70, 10); octx.fill(); octx.stroke();
  octx.fillStyle = "#b3a48a"; octx.font = "bold 16px Georgia, serif"; octx.textAlign = "center"; octx.textBaseline = "alphabetic";
  octx.fillText(text, bx + bw / 2, by + 22);
  octx.fillStyle = t.crit === "success" ? "#8fe07a" : t.crit === "fail" ? "#ff7a63" : "#efe4cf";
  octx.font = "bold 34px Georgia, serif";
  octx.fillText(t.total, bx + bw / 2, by + 58);
  // NATURAL 20! springs up; Natural 1 drops in and sags
  if (t.effect) {
    const s = since / 1000;
    const nat20 = t.effect === "nat20";
    const scale = nat20 ? (s < 0.35 ? 0.3 + (s / 0.35) * 0.95 : 1.25 - Math.min(0.25, (s - 0.35) * 1.2)) : 1;
    const drop = nat20 ? 0 : Math.max(0, 1 - s / 0.45);
    const bounce = nat20 ? 0 : Math.abs(Math.sin(Math.min(1, s / 0.9) * Math.PI * 2.5)) * Math.max(0, 1 - s / 0.9) * 14;
    octx.translate(W / 2, by - 40 - drop * 160 - bounce);
    octx.rotate(nat20 ? Math.sin(s * 6) * 0.03 : Math.min(0.12, s * 0.15));
    octx.scale(scale, scale);
    octx.font = `bold ${nat20 ? 64 : 54}px Georgia, serif`;
    octx.textAlign = "center"; octx.textBaseline = "middle";
    octx.shadowColor = nat20 ? "#ffcf40" : "#ff2a10"; octx.shadowBlur = 24 + (nat20 ? 10 * Math.sin(s * 12) : 0);
    octx.lineWidth = 6; octx.strokeStyle = "rgba(20,12,4,0.9)";
    const word = nat20 ? "NATURAL 20!" : "Natural 1…";
    octx.strokeText(word, 0, 0);
    octx.fillStyle = nat20 ? "#ffe07a" : "#ff6a50";
    octx.fillText(word, 0, 0);
  }
  octx.restore();
}

/** For tests: how many faces and corners each die shape has, and whether every face is flat. */
export function _shapeInfo(sides: number) {
  const s = shapeFor(sides);
  const flat = s.faces.every((f, fi) => f.every((m) => Math.abs(dot(sub(s.verts[m], s.verts[f[0]]), s.normals[fi])) < 1e-6));
  return { faces: s.faces.length, verts: s.verts.length, flat, uvCorners: s.uv.length };
}

/** For tests: run a throw's physics without drawing anything. */
export function _simulate(dice: { sides: number; value: number; kept: boolean }[], size = 1) {
  const r = simulate(dice, size);
  return { frames: r.frames, tops: r.tops, impacts: r.impacts.length, final: r.rec.map((f) => Array.from(f.slice((r.frames - 1) * 7, (r.frames - 1) * 7 + 3))), bounds };
}
