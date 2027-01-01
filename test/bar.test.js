// The bar on its own: what goes in adds up, and two pieces next to each other never look the same.
import assert from "node:assert/strict";
import { test } from "node:test";
import { makePage } from "./page.js";

makePage();
const { bar, cut, empty, fill, filled, ready, spot } = await import("../public/bar.js");
const sizes = () => bar.pieces.map(({ size }) => size);

test("pieces add up, never two alike next to each other, and no crumbs", () => {
  for (let i = 0; i < 3000; i++) {
    const total = 1 + Math.floor(Math.random() * 100);
    const before = [0, 4, 9, 16][i % 4];
    const pieces = cut(total, before);
    assert.equal(pieces.reduce((sum, one) => sum + one), total);
    if (total > 2) assert.ok(Math.min(...pieces) > 2, `${pieces}`);
    assert.ok(Math.max(...pieces) < 22, `${pieces}`);
    assert.ok(pieces.every((one, i) => one !== pieces[i + 1]), `${pieces}`);
  }
  assert.deepEqual(cut(0), []);
});

test("how far the bar is, when you open the page", () => {
  empty();
  bar.percent = 43;
  fill(43);
  assert.deepEqual([filled(), ready()], [43, 0]);
  fill(61); // you were away for a while
  assert.equal(filled(), 61);
  fill(5); // and then you picked another copy
  assert.equal(filled(), 5);
  fill(0);
  assert.deepEqual(sizes(), []);
});

test("the pieces fit in the bar: no holes, and the last one ends where the bar ends", () => {
  for (const wide of [141, 170, 183, 354]) {
    bar.wide = wide;
    let from = 0;
    let end = 0;
    for (const size of cut(100)) {
      const [left, width] = spot(from, size);
      assert.equal(left, end);
      from += size;
      end = left + width + (from < 100 ? 1 : 0); // between two pieces you see one pixel of the hole
    }
    assert.equal(end, wide);
  }
});
