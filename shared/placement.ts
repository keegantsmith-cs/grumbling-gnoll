/** Finding empty spots on a map so new monsters never land on top of someone's token. */
export type Spot = { x: number; y: number; size: number };

/** Do two tokens (centres x,y and sizes in grid squares) overlap? Touching edges is fine. */
export function overlaps(a: Spot, b: Spot, grid: number): boolean {
  const reach = ((a.size + b.size) * grid) / 2 - 1;
  return Math.abs(a.x - b.x) < reach && Math.abs(a.y - b.y) < reach;
}

/**
 * Picks `count` free, grid-aligned spots as close to (cx, cy) as possible, never overlapping `taken`
 * (or each other) and always inside the map. Falls back to the plain middle if the map is completely full.
 */
export function freeSpots(opts: { count: number; size: number; grid: number; offX: number; offY: number; cx: number; cy: number; width: number; height: number; taken: Spot[] }): { x: number; y: number }[] {
  const { count, size, grid: g, offX, offY, cx, cy, width, height } = opts;
  const snap = (v: number, off: number) => (Math.round(size) % 2 === 0 ? Math.round((v - off) / g) * g + off : Math.floor((v - off) / g) * g + off + g / 2);
  const half = (size * g) / 2;
  const base = { x: snap(cx, offX), y: snap(cy, offY) };
  const range = Math.min(40, Math.ceil(Math.max(width, height) / g));
  const cands: { x: number; y: number; d: number }[] = [];
  for (let dy = -range; dy <= range; dy++) {
    for (let dx = -range; dx <= range; dx++) {
      const x = base.x + dx * g, y = base.y + dy * g;
      if (x - half < 0 || y - half < 0 || x + half > width || y + half > height) continue;
      // prefer a tidy block close to the middle: nearest first, ties broken left-to-right then top-to-bottom
      cands.push({ x, y, d: dx * dx + dy * dy });
    }
  }
  cands.sort((a, b) => a.d - b.d || a.y - b.y || a.x - b.x);
  const placed: Spot[] = [...opts.taken];
  const out: { x: number; y: number }[] = [];
  for (let i = 0; i < count; i++) {
    const pick = cands.find((c) => !placed.some((t) => overlaps({ x: c.x, y: c.y, size }, t, g)));
    const spot = pick ?? { x: base.x, y: base.y };
    out.push({ x: spot.x, y: spot.y });
    placed.push({ x: spot.x, y: spot.y, size });
  }
  return out;
}
