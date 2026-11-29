// The 3D dice: correct shapes, throws that settle on the table, and the server's number always on the face that lands up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { _shapeInfo, _simulate, _labelFaces } from "../client/src/components/dice3d.ts";

test("every die has the right number of flat faces", () => {
  const want: Record<number, [number, number]> = { 4: [4, 4], 6: [6, 8], 8: [8, 6], 10: [10, 12], 12: [12, 20], 20: [20, 12], 100: [10, 12] };
  for (const [sides, [faces, verts]] of Object.entries(want)) {
    const s = _shapeInfo(Number(sides));
    assert.equal(s.faces, faces, `d${sides} faces`);
    assert.equal(s.verts, verts, `d${sides} corners`);
    assert.ok(s.flat, `d${sides} faces are flat`);
  }
});

test("throws settle on the table within a few seconds and pick a real face", () => {
  for (let i = 0; i < 8; i++) {
    const dice = [4, 6, 8, 10, 12, 20, 20, 6].map((sides) => ({ sides, value: 1, kept: true }));
    const r = _simulate(dice, 0.9);
    assert.ok(r.frames <= 300);
    r.final.forEach(([x, y, z], k) => {
      assert.ok(Math.abs(x) <= r.bounds.x + 0.5 && z <= r.bounds.zNear + 0.5 && z >= r.bounds.zFar - 0.5, `die ${k} stays on the table`);
      assert.ok(y > 0 && y < 4, `die ${k} rests on the table (y=${y})`);
    });
    r.tops.forEach((t, k) => assert.ok(t >= 0 && t < _shapeInfo(dice[k].sides).faces || (dice[k].sides === 4 && t < 4)));
    assert.ok(r.impacts > 0, "the dice clatter");
  }
});

test("the face that lands on top always shows the server's number, and every face is different", () => {
  for (const sides of [4, 6, 8, 10, 12, 20]) {
    const count = sides === 10 ? 10 : sides;
    for (let value = 1; value <= sides; value++) {
      const top = Math.floor(Math.random() * count);
      const labels = _labelFaces(sides, count, top, value);
      assert.equal(labels[top], String(value));
      assert.equal(new Set(labels).size, count, `d${sides} has no repeated numbers`);
    }
  }
  const pct = _labelFaces(100, 10, 3, 73);
  assert.equal(pct[3], "73");
});
