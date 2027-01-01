// The T. rex: every picture of him is whole, and he does what fits.
import assert from "node:assert/strict";
import { test } from "node:test";
import { dances, makeRex, picture } from "../public/rex.js";

// A page with nothing on it but a search box. t.mock.timers makes twenty seconds go by in no time.
function start(t, { isOff = false, isCalm = false } = {}) {
  const on = [];
  const pen = { fillRect() {} };
  const document = { documentElement: { dataset: { rex: isOff ? "off" : "on" } }, createElement: () => ({ dataset: {}, style: {}, getContext: () => pen }) };
  Object.assign(globalThis, { document, devicePixelRatio: 1, matchMedia: () => ({ matches: isCalm }) });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const rex = makeRex({ append: (canvas) => on.push(canvas) });
  const [canvas] = on;
  const look = () => ({ scene: canvas.dataset.scene, spots: JSON.parse(canvas.key)[1] });
  // Everything he does in so many seconds, in order
  const watch = (seconds) => {
    const seen = [look().scene];
    for (let i = 0; i < seconds * 10; i++) {
      t.mock.timers.tick(100);
      if (look().scene !== seen.at(-1)) seen.push(look().scene);
    }
    return seen;
  };
  return { rex, on, look, watch };
}

test("every picture of every dance is whole, and he stands on the floor", () => {
  for (const name of ["bop", "moonwalk", "kickstep", "spin"]) assert.ok(name in dances, name);
  for (const [name, { moves }] of Object.entries(dances)) {
    for (const move of moves) {
      const rows = picture(move);
      const what = `${name} ${JSON.stringify(move)}`;
      assert.equal(rows.length, 32, what);
      assert.ok(rows.every((row) => row.length === 40 && /^[.#hbdkwm1-6]+$/.test(row)), what); // one letter too many, and he'd be in pieces
      assert.match(rows[31 - (move.jump ?? 0)], /[#d]/, `${what} floats`);
      if (!["front", "glad"].includes(move.whole)) assert.deepEqual([1, 2, 3, 4, 5, 6].filter((spot) => !rows.join("").includes(spot)), [], what); // you see how far the download is
    }
  }
});

test("he sleeps until a download starts, and then he dances until it's done: never the same dance twice in a row", (t) => {
  const { rex, look, watch } = start(t);
  let dice = 0;
  t.mock.method(Math, "random", () => (dice = (dice + 0.37) % 1)); // so it goes the same way every time you test
  assert.deepEqual(watch(20), ["nap"]);
  rex.feel("busy", 0.4);
  assert.equal(look().scene, "wake");
  const seen = watch(300);
  assert.ok(!seen.includes("nap") && !seen.includes("lieDown"));
  assert.equal(look().spots, 2);
  const danced = seen.filter((name) => name in dances);
  assert.ok(danced.length > 10);
  assert.ok(danced.every((name, i) => name !== danced[i - 1]), danced.join());
  assert.ok(new Set(danced).size >= 4, danced.join()); // with your own dance it can be more
  assert.ok(seen.every((name, i) => !(name in dances) || ["wake", "stand"].includes(seen[i - 1])), "after a dance he takes a breath");
  rex.cheer();
  rex.feel("asleep", 1);
  assert.deepEqual(watch(10), ["cheer", "lieDown", "nap"]);
  assert.equal(look().spots, 6);
});

test("it's stuck: he stands there, and dances again when it goes on", (t) => {
  const { rex, watch } = start(t);
  rex.feel("waiting", 0.5);
  assert.deepEqual(watch(30), ["wake", "stand"]);
  rex.feel("busy", 0.5);
  assert.ok(watch(5).at(-1) in dances);
});

test("you type: he looks, and he goes back to sleep when the box is empty again", (t) => {
  const { rex, watch } = start(t);
  rex.wonder(true);
  assert.deepEqual(watch(20), ["wake", "peek"]);
  rex.wonder(true); // the next letter
  assert.deepEqual(watch(1), ["peek"]);
  rex.hop(); // you clicked Add
  assert.deepEqual(watch(5), ["hop", "peek"]);
  rex.wonder(false);
  assert.deepEqual(watch(10), ["peek", "lieDown", "nap"]);
});

test("you type while something downloads: he looks for a moment, and then he dances on", (t) => {
  const { rex, look, watch } = start(t);
  rex.feel("busy", 0.1);
  watch(3);
  rex.wonder(true);
  assert.equal(look().scene, "peek");
  assert.ok(watch(6).at(-1) in dances);
});

test("you turned him off, or you told Windows that you don't want things to move", (t) => {
  const off = start(t, { isOff: true });
  for (const what of ["feel", "wonder", "hop", "cheer"]) off.rex[what]("busy", 1); // the page doesn't have to know
  assert.equal(off.on.length, 0);
  t.mock.timers.reset();
  const { rex, on } = start(t, { isCalm: true });
  const pictures = new Set();
  const sit = (seconds) => {
    for (let i = 0; i < seconds * 10; i++) {
      t.mock.timers.tick(100);
      pictures.add(on[0].key);
    }
    return pictures.size;
  };
  assert.equal(sit(20), 1);
  rex.feel("busy", 0.5);
  sit(5);
  pictures.clear();
  assert.equal(sit(60), 1); // he's up, and he stands still
});
