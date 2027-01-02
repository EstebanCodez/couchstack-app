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
const moving = { ...movie, state: "waiting", percent: 100, words: "Moving to your library." };
const ready = { ...movie, state: "ready", words: "Ready.", came: "2026-12-02T20:00:00Z" };
const see = (...items) => tell(items, {}, () => {});

// Where he is, every step. And what may never happen.
let last;
function look() {
  if (field.hidden) return (last = null);
  const [left, top] = him.style.transform.match(/-?[\d.]+/g).map(Number);
  if (him.hidden) assert.ok(left >= wide, `he's on your screen, at ${left}, and you can't see him`);
  const feet = top + 64 - (200 + floor * 2); // above the bar or below it. 0 is on it
  const middle = left + 40;
  if (feet === 0 && left < wide) assert.ok(middle >= -2 && middle <= wide + 2, `he walks on nothing, at ${middle}`);
  if (last && left < wide) assert.ok(Math.hypot(left - last[0], top - last[1]) < 110, `he was at ${last}, and now he's at ${left},${top}`);
  last = [left, top];
}

// The last piece is in. Within two seconds he's dancing in the middle of the bar, and within ten he's gone.
async function dances() {
  const poses = new Set();
  let started;
  let seconds = 0;
  while (!field.hidden) {
    await page.pass(0.05, look);
    seconds += 0.05;
    if (last?.[0] !== wide / 2 - 40) continue;
    started ??= seconds;
    poses.add(canvas.key);
  }
  assert.ok(started < 2, `he starts after ${started} s`);
  assert.ok(seconds < 10, `he's gone after ${seconds} s`);
  assert.ok(poses.size > 6, `that's a dance: ${poses.size}`);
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

  // All of it is here, and it isn't in the library yet. He dances right away, and goes home. He never stands there staring.
  see(moving);
  let seconds = 0;
  while (filled() < 100) await page.pass(0.05, look), assert.ok((seconds += 0.05) < 30);
  await dances();
  await page.pass(60, look);
  assert.equal(field.hidden, true); // he sleeps, and it can take as long as it wants
  assert.deepEqual([page.going.hidden, page.words(), page.number(), page.going.className], [false, "Almost there.", "100%", ""]);
  const sizes = bar.pieces.map(({ size }) => size);

  see(ready);
  await page.pass(1, look);
  assert.deepEqual([page.words(), page.number(), field.hidden], ["It's in your Library.", "Ready", true]);
  assert.equal(filled(), 100);
  assert.ok(new Set(sizes).size > 2, `big ones and small ones: ${sizes}`);
  await page.pass(6, look);
  assert.deepEqual([page.going.hidden, field.hidden], [true, true]);
});

test("it's in while he still dances: it says so right away, and he goes home", async () => {
  see(moving);
  await page.pass(3, look);
  assert.equal(page.number(), "100%");
  see(ready);
  assert.deepEqual([page.words(), page.number(), field.hidden], ["It's in your Library.", "Ready", false]);
  await page.pass(7, look);
  assert.deepEqual([page.going.hidden, field.hidden], [false, true]); // you get a moment to press Watch
  await page.pass(5, look);
  assert.equal(page.going.hidden, true);
});

test("he's home already, and you pick another copy: he comes back for it", async () => {
  see(moving);
  await page.pass(12, look);
  assert.deepEqual([page.number(), field.hidden], ["100%", true]);
  see(going(20));
  await page.pass(8, look);
  assert.deepEqual([page.number(), field.hidden], ["20%", false]);
  see(moving);
  await page.pass(45, look);
  assert.deepEqual([page.number(), field.hidden], ["100%", true]); // and he dances for that one too
  see({ ...movie, state: "stuck", words: "Your drive is full." });
  await page.pass(1, look);
  assert.equal(page.going.hidden, true); // it won't go in. So it's in the list, with the reason
});

test("Radarr stops at 100%: nothing to dance about, so he goes home", async () => {
  see(going(98));
  await page.pass(3, look);
  tell([], { movie: true }, () => {});
  see({ ...moving, isLost: true });
  let isDancing = false;
  await page.pass(20, () => (look(), (isDancing ||= last?.[0] === wide / 2 - 40)));
  assert.deepEqual([isDancing, field.hidden, page.going.hidden], [false, true, false]);
  see();
  await page.pass(2, look);
  assert.equal(page.going.hidden, true);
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

test("nothing comes in: he waits for it, and goes on when it does", async () => {
  see(going(40));
  await page.pass(0.2, look);
  assert.equal(page.number(), "40%"); // that's in already, so it doesn't wait for him
  await page.pass(2, look);
  for (let i = 0; i < 10; i++) {
    see({ ...going(40), state: "stuck" });
    await page.pass(5, look);
  }
  const spot = last?.join(); // he's at home by now
  await page.pass(5, () => (look(), assert.equal(last?.join(), spot)));
  see(going(60));
  await page.pass(15, look);
  assert.ok(filled() > 40);
  see();
  await page.pass(10, look);
  assert.equal(field.hidden, true);
});

test("nothing comes in for ten minutes: he doesn't stand there, he goes home to nap. And he's back when it goes on", async () => {
  let still = 0;
  let most = 0;
  let spot;
  const watch = () => {
    look();
    still = last && last.join() === spot ? still + 0.05 : 0;
    most = Math.max(most, still);
    spot = last?.join();
  };
  see(going(40));
  await page.pass(5, watch);
  for (let i = 0; i < 120; i++) {
    see({ ...going(47), state: "stuck" });
    await page.pass(5, watch);
  }
  assert.ok(most < 35, `he stood there for ${most} s`);
  assert.deepEqual([field.hidden, page.going.hidden, filled()], [true, false, 47]); // what was there is in, and the download stays on top
  see(going(60));
  await page.pass(1, watch);
  assert.equal(field.hidden, false);
  await page.pass(15, watch);
  assert.ok(filled() > 47);
  see();
  await page.pass(10, look);

  see({ ...going(30), state: "stuck" }); // you open the page, and it's like that already. Then he doesn't even get up
  await page.pass(5, () => assert.equal(field.hidden, true));
  assert.equal(page.number(), "30%");
  see(going(100));
  await page.pass(2, look);
  for (let i = 0; i < 800 && filled() < 100; i++) await page.pass(0.05, look); // in small steps, or you miss a part of his dance
  await dances(); // once
  see(ready);
  await page.pass(20, () => assert.equal(field.hidden, true));
});

test("he sniffs around for one, and another one comes in: he goes home first, and then he brings that one", async () => {
  const search = { ...movie, state: "searching", words: "Looking for a good copy." };
  const other = { ...going(40), number: 2, title: "Metropolis" };
  see(search);
  await page.pass(4, look);
  see(search, other);
  let wasHome = false;
  await page.pass(12, () => {
    look();
    wasHome ||= field.hidden;
  });
  assert.deepEqual([wasHome, page.going.dataset.id, page.number()], [true, "movie-2", "40%"]);
  see();
  await page.pass(10, look);
});

test("you were on another tab, and it's a lot further now: he walks on to where his piece goes", async () => {
  for (let i = 0; i < 20; i++) {
    see(going(10));
    await page.pass(3, look);
    see(going(22));
    while (him.hidden) await page.pass(0.05, look);
    await page.pass(0.5 + i / 8, look);
    see(going(85)); // more than half of the bar at once
    let old = filled();
    await page.pass(0.4, () => (look(), (old = filled()))); // one that was falling already, lands where it was going
    await page.pass(6, () => {
      look();
      const at = last && last[0] + 40; // his middle, when his piece gets in
      if (filled() > old) assert.ok(at > (old / 100) * wide - 45, `he's at ${at}, and the bar is at ${old}`);
      old = filled();
    });
    see();
    await page.pass(8, look);
  }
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

test("he's away to get a piece: you don't see him, also when the window gets wider", async () => {
  see(going(3));
  await page.pass(8, look);
  let away = 0;
  await page.pass(6, () => {
    look();
    if (him.hidden) away++;
  });
  assert.ok(away > 0);
  see(going(30));
  await page.pass(12, look);
  assert.ok(filled() > 3); // and he came back with it
  see();
  await page.pass(10, look);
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

test("the bar isn't on your screen yet when he starts: he waits for that, and then he brings it", async () => {
  const { clientWidth } = bar.place;
  bar.place.clientWidth = bar.wide = 0;
  see(going(40));
  await page.pass(3);
  bar.place.clientWidth = clientWidth;
  await page.pass(3, look);
  see(going(60));
  await page.pass(15, look);
  assert.ok(filled() > 40, `it's at ${filled()}%`);
  see();
  await page.pass(10, look);
});
