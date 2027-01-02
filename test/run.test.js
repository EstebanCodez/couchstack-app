// The T. rex brings your download, in pieces. The number has to wait for him, and he may never walk on nothing.
import assert from "node:assert/strict";
import { test } from "node:test";
import { makePage } from "./page.js";

const page = makePage();
const { tell } = await import("../public/going.js");
const { bar, filled, floor } = await import("../public/bar.js");
const [field, him] = page.all.filter(({ name }) => name === "div");
const [, canvas] = page.all.filter(({ name }) => name === "canvas"); // the first one is for on the search box
const wide = 340;

const movie = { kind: "movie", number: 1, title: "Nosferatu" };
const going = (percent) => ({ ...movie, state: "downloading", percent, words: "", left: "About 6 minutes left." });
const ready = { ...movie, state: "ready", words: "Ready.", came: "2026-12-02T20:00:00Z" };
const see = (...items) => tell(items, {}, () => {});

// Where he is, every step. And what may never happen.
let last;
function look() {
  if (field.hidden) return (last = null);
  const [left, top] = him.style.transform.match(/-?[\d.]+/g).map(Number);
  const feet = top + 64 - (200 + floor * 2); // above the bar or below it. 0 is on it
  const middle = left + 40;
  if (feet === 0 && left < wide) assert.ok(middle >= -2 && middle <= wide + 2, `he walks on nothing, at ${middle}`);
  if (last && left < wide) assert.ok(Math.hypot(left - last[0], top - last[1]) < 110, `he was at ${last}, and now he's at ${left},${top}`);
  last = [left, top];
}

test("he brings all of it, and the number waits for him", async () => {
  see();
  await page.pass(1, look);
  assert.equal(field.hidden, true); // he sleeps on the search box
  see({ ...movie, state: "searching", words: "Looking for a good copy." });
  await page.pass(3, look);
  assert.equal(field.hidden, false);
  see(going(0));
  await page.pass(8, look);
  assert.equal(page.number(), "0%");

  see(going(24));
  let count = bar.pieces.length;
  await page.pass(0.8, look);
  assert.deepEqual([page.number(), count], ["0%", 0]); // it's in, and he isn't back yet
  for (const percent of [24, 24, 38, 55, 71, 93]) {
    see(going(percent));
    await page.pass(5, () => {
      look();
      assert.ok(parseInt(page.number()) <= Math.round(filled()), "the number never goes before the piece");
      assert.ok(filled() <= bar.percent);
      assert.ok(bar.pieces.length - count < 2); // one by one
      count = bar.pieces.length;
    });
  }
  assert.ok(filled() > 38);

  // It's all here, and it isn't in the library yet. So he dances until it is, and he never stands there staring.
  const moving = { ...movie, state: "waiting", percent: 100, words: "Moving to your library." };
  see(moving);
  await page.pass(25, look);
  assert.deepEqual([page.words(), page.number()], ["Almost there.", "100%"]);
  const poses = new Set();
  let same = 0;
  for (let i = 0; i < 12; i++) {
    see(moving);
    await page.pass(5, () => {
      look();
      assert.equal(last[0], wide / 2 - 40, "in the middle");
      same = poses.has(canvas.key) && canvas.key === look.before ? same + 1 : 0;
      poses.add((look.before = canvas.key));
      assert.ok(same < 20, "he stands still");
    });
  }
  assert.ok(poses.size > 15, `more than one dance: ${poses.size}`);
  see({ ...moving, state: "stuck", words: "There's no room." });
  for (let i = 0; i < 8; i++) await page.pass(1, look), see({ ...moving, state: "stuck", words: "There's no room." });
  const pose = canvas.key;
  await page.pass(2, look);
  assert.equal(canvas.key, pose, "something's wrong, so there's nothing to dance about");

  see(ready);
  await page.pass(3, look);
  assert.equal(page.number(), "Ready");
  const sizes = bar.pieces.map(({ size }) => size);
  assert.equal(filled(), 100);
  assert.ok(new Set(sizes).size > 2, `big ones and small ones: ${sizes}`);
  await page.pass(15, look);
  assert.deepEqual([page.going.hidden, field.hidden], [true, true]); // he's back on the search box
});

test("a slow download: he's gone a bit longer, and then he comes with a small one", async () => {
  see(going(10));
  await page.pass(5, look);
  for (let percent = 10; percent < 14; percent++) {
    see(going(percent));
    await page.pass(30, look);
  }
  assert.ok(filled() >= 12 && filled() <= 13, `${filled()}`);
  see(); // you removed it, while he was off your screen
  await page.pass(8, look);
  assert.deepEqual([page.going.hidden, field.hidden], [true, true]);
});

test("nothing comes in: he waits on the bar, and goes on when it does", async () => {
  see(going(40));
  await page.pass(0.2, look);
  assert.equal(page.number(), "40%"); // that's in already, so it doesn't wait for him
  await page.pass(2, look);
  for (let i = 0; i < 10; i++) {
    see({ ...going(40), state: "stuck" });
    await page.pass(5, look);
  }
  const spot = last.join();
  await page.pass(5, () => (look(), assert.equal(last.join(), spot)));
  see(going(60));
  await page.pass(15, look);
  assert.ok(filled() > 40);
  see();
  await page.pass(10, look);
  assert.equal(field.hidden, true);
});

test("it goes very fast while he carries something: never more than there is", async () => {
  for (const to of [90, 100]) {
    for (let i = 0; i < 12; i++) {
      see(going(0));
      await page.pass(3 + i / 4);
      see(going(24));
      await page.pass(1.5 + i / 2);
      see(going(to));
      await page.pass(6, () => assert.ok(filled() <= to, `${filled()} in the bar, and ${to} is in`));
      see();
      await page.pass(8);
    }
  }
});

test("qBittorrent checks the files that are there already: that goes up too", async () => {
  const check = (percent) => ({ ...going(percent), state: "stuck", left: undefined, words: "Checking the files that are already here." });
  for (let i = 0; i < 10; i++) {
    see(check(0));
    await page.pass(5, look);
  }
  for (const percent of [20, 45, 45, 45]) {
    see(check(percent));
    await page.pass(6, look);
  }
  assert.ok(filled() > 20, `${filled()}`);
  see();
  await page.pass(10, look);
  assert.equal(field.hidden, true);
});

test("an answer comes in while he jumps home: the row stays away", async () => {
  see(going(90));
  await page.pass(4, look);
  let isGone = false;
  for (let i = 0; i < 400 && !page.going.hidden; i++) {
    see(ready);
    await page.pass(0.1, look);
    if (page.going.className.includes("gone")) isGone = true;
    else assert.equal(isGone && !page.going.hidden, false, "it came back");
  }
  assert.deepEqual([isGone, page.going.hidden], [true, true]);
  await page.pass(5, look);
});
