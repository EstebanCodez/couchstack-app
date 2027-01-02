// A download from Add to Ready, with the T. rex off. So the bar fills up by itself.
import assert from "node:assert/strict";
import { test } from "node:test";
import { makePage } from "./page.js";

const page = makePage({ rex: "off" });
const { tell, isOnTop } = await import("../public/going.js");
const { bar, filled } = await import("../public/bar.js");

const movie = { kind: "movie", number: 1, title: "Nosferatu" };
const show = { kind: "show", number: 1, title: "Pioneer One" }; // the same number, and something else
const going = (percent, minutes = 6) => ({ state: "downloading", percent, words: `Downloading, ${percent}%.`, left: `About ${minutes} minutes left.` });
const looking = { state: "searching", words: "Looking for a good copy." };
const here = (came) => ({ state: "ready", words: "Ready.", came });
const see = (...items) => tell(items, {}, () => {});
const isOn = () => !page.going.hidden;

test("you open the page halfway: it starts there, and goes on", async () => {
  see({ ...movie, ...going(40) });
  await page.pass(4);
  assert.deepEqual([page.words(), page.number()], ["About 6 minutes left.", "40%"]);
  see({ ...movie, ...going(47) });
  await page.pass(4);
  assert.deepEqual([page.number(), filled()], ["47%", 47]);
  see();
  await page.pass(3);
  assert.equal(isOn(), false);
});

test("from Add to Ready", async () => {
  see();
  await page.pass(1);
  assert.equal(isOn(), false); // nothing is coming in, so there's nothing on top
  see({ ...movie, ...looking });
  await page.pass(2);
  assert.deepEqual([isOn(), page.words(), page.number()], [true, "Looking for a good copy.", ""]);
  see({ ...movie, ...going(0) });
  await page.pass(0.5);
  assert.equal(page.words(), "Found one.");
  see({ ...movie, ...going(30, 5) });
  await page.pass(8);
  assert.deepEqual([page.words(), page.number(), filled()], ["About 5 minutes left.", "30%", 30]);
  see({ ...movie, state: "waiting", percent: 100, words: "Moving to your library." });
  await page.pass(10);
  assert.deepEqual([page.words(), page.number()], ["Almost there.", "100%"]);
  see({ ...movie, ...here("2026-12-02T20:00:00Z") });
  await page.pass(1);
  assert.deepEqual([page.words(), page.number(), page.going.className], ["It's in your Library.", "Ready", "done"]);
  await page.pass(12);
  assert.equal(isOn(), false);
  see({ ...movie, ...here("2026-12-02T20:00:00Z") });
  await page.pass(1);
  assert.equal(isOn(), false); // it doesn't come back
});

test("nothing found: it says so, and goes back to the list", async () => {
  see({ ...movie, ...looking });
  await page.pass(2);
  see({ ...movie, state: "looking", words: "No good download found.", looked: "Last searched a minute ago" });
  await page.pass(0.5);
  assert.deepEqual([isOn(), page.words(), isOnTop(movie)], [true, "No good download found.", true]);
  await page.pass(3);
  assert.deepEqual([isOn(), isOnTop(movie)], [false, false]);
});

test("it looked, and then it has to wait for something else: nothing was found, so it doesn't say so", async () => {
  see({ ...movie, ...looking });
  await page.pass(2);
  see({ ...movie, state: "stuck", words: "Radarr can't reach qBittorrent." });
  await page.pass(0.2, () => assert.notEqual(page.words(), "Found one."));
  await page.pass(1);
  assert.equal(isOn(), false);
});

test("two at once: one on top, and when it's in, the other one", async () => {
  const other = { ...show, ...going(20, 30) };
  see({ ...movie, ...going(70) }, other);
  await page.pass(5);
  assert.deepEqual([isOnTop(movie), isOnTop(show), page.number()], [true, false, "70%"]);
  see({ ...movie, ...here("2026-12-03T20:00:00Z") }, other);
  await page.pass(16);
  assert.deepEqual([isOnTop(show), page.number(), page.words()], [true, "20%", "About 30 minutes left."]);
  see(other, { ...movie, ...going(40) }); // you picked another copy of the movie
  await page.pass(3);
  assert.equal(isOnTop(show), true); // the first one stays on top
  see();
  await page.pass(3);
  assert.equal(isOn(), false); // you removed them
});

test("Radarr doesn't answer: the download stays where it was", async () => {
  see({ ...movie, ...going(50) });
  await page.pass(5);
  tell([], { movie: true }, () => {});
  await page.pass(5);
  assert.deepEqual([isOn(), page.words(), page.number()], [true, "Waiting for Radarr to answer.", "50%"]);
  tell([], { show: true }, () => {}); // it's Sonarr that's closed, and you removed the movie
  await page.pass(3);
  assert.equal(isOn(), false);
});

test("another copy: the bar goes back, and so does the number", async () => {
  const second = (percent) => ({ ...show, ...here("2026-12-01T20:00:00Z"), second: "downloading", percent, left: "Another copy. About 6 minutes left." });
  see(second(80));
  await page.pass(5);
  assert.equal(page.number(), "80%");
  see(second(3));
  await page.pass(2);
  assert.deepEqual([page.number(), filled()], ["3%", 3]);
  see({ ...show, ...here("2026-12-01T20:00:00Z") }); // it wasn't better, so you keep the old one
  await page.pass(2);
  assert.equal(isOn(), false);
});

test("nothing comes in for half a minute: then it counts as stuck", async () => {
  const stuck = { ...movie, state: "stuck", percent: 30, words: "Nobody is sharing it right now." };
  see({ ...movie, ...going(30) });
  await page.pass(3);
  for (let i = 0; i < 5; i++) see(stuck);
  assert.equal(bar.isStuck, false);
  see(stuck);
  assert.deepEqual([bar.isStuck, page.going.className], [true, "stuck"]);
  see({ ...movie, ...going(31) });
  assert.equal(bar.isStuck, false);
  see();
  await page.pass(3);
});

test("one that stands still makes room for one that moves, and it's back after that", async () => {
  const stuck = { ...movie, state: "stuck", percent: 30, words: "Nobody is sharing it right now." };
  see({ ...movie, ...going(30) });
  await page.pass(3);
  for (let i = 0; i < 10; i++) {
    see(stuck, { ...show, ...going(10 + i) });
    await page.pass(5);
  }
  assert.deepEqual([isOnTop(show), page.number()], [true, "19%"]);
  const mine = { ...show, ...here("2026-12-07T20:00:00Z") };
  for (let i = 0; i < 5; i++) {
    see(stuck, mine);
    await page.pass(5);
  }
  assert.deepEqual([isOnTop(movie), page.number(), page.words()], [true, "30%", "Nobody is sharing it right now."]);
  see();
  await page.pass(3);
});

test("one that it still looks for makes room for one that comes in, and it doesn't say that it found anything", async () => {
  const heard = new Set();
  see({ ...movie, ...looking });
  await page.pass(3);
  for (let i = 0; i < 3; i++) {
    see({ ...movie, ...looking }, { ...show, ...going(40) });
    await page.pass(5, () => heard.add(page.words()));
  }
  assert.deepEqual([isOnTop(show), page.number()], [true, "40%"]);
  assert.deepEqual([...heard], [looking.words, "About 6 minutes left."]);
  see();
  await page.pass(3);
});

test("Radarr closes while it's searching: it says so", async () => {
  see({ ...movie, ...looking });
  await page.pass(2);
  tell([], { movie: true }, () => {});
  await page.pass(1);
  assert.equal(page.words(), "Waiting for Radarr to answer.");
  see({ ...movie, ...looking });
  await page.pass(1);
  assert.equal(page.words(), "Looking for a good copy.");
  see();
  await page.pass(4);
});

test("the file is in, and Jellyfin didn't find it yet: it waits three minutes for that", async () => {
  const unseen = (minutes) => ({ ...movie, state: "unseen", words: "It's here, but Jellyfin hasn't found it yet.", came: new Date(Date.now() - minutes * 60_000).toISOString() });
  see({ ...movie, ...going(90) });
  await page.pass(3);
  see(unseen(1));
  await page.pass(5);
  assert.deepEqual([page.words(), page.number()], ["Almost there.", "100%"]);
  see(unseen(4));
  await page.pass(2);
  assert.equal(page.words(), "It's in your Library.");
  await page.pass(12);
  assert.equal(isOn(), false);
});

test("a season in loose episodes: one is in, and the bar doesn't go back for that", async () => {
  const season = (percent, came, done, coming) => ({ ...show, ...going(percent), came, episodes: { done, coming, missing: coming } });
  see(season(51, "2026-12-04T20:00:00Z", 0, 3));
  await page.pass(5);
  see(season(54, "2026-12-04T21:00:00Z", 0, 3)); // the first one is in, and Sonarr still counts it
  await page.pass(5);
  see(season(31, "2026-12-04T21:00:00Z", 1, 2)); // now it only counts the other two
  await page.pass(5);
  assert.deepEqual([page.number(), filled()], ["54%", 54]);
  see(season(67, "2026-12-04T21:00:00Z", 1, 2)); // those two are halfway from there, and so is the bar
  await page.pass(12);
  assert.deepEqual([page.number(), filled()], ["78%", 78]);
  see();
  await page.pass(3);
});

test("Sonarr finds the episodes one by one: it's only 100% when the last one is here", async () => {
  const season = (percent, done, missing = 4 - done) => ({ ...show, ...going(percent), came: done && `2026-12-05T20:0${done}:00Z`, episodes: { done, coming: 1, missing } });
  const numbers = [];
  for (let done = 0; done < 4; done++) {
    for (const answer of [season(0, done), season(50, done), season(100, done), { ...season(0, done), ...looking, percent: undefined }]) {
      see(answer);
      await page.pass(8);
      numbers.push(Number.parseInt(page.number()));
    }
  }
  assert.deepEqual(numbers, [0, 12, 25, 25, 25, 37, 50, 50, 50, 62, 75, 75, 75, 87, 100, 100]);
  see();
  await page.pass(3);

  see(season(50, 2)); // you open the page halfway, and it says the same as on your phone
  await page.pass(4);
  assert.equal(page.number(), "62%");
  see(season(30, 2)); // you picked another copy of that one
  await page.pass(8);
  assert.equal(page.number(), "57%");
  see({ ...season(undefined, 3), state: "looking", words: "No good download found." }); // nobody has the others
  await page.pass(3);
  assert.equal(isOn(), false);
});

test("the first copy is in, and you picked another one: that one starts at the beginning", async () => {
  const second = (one, percent, more) => ({ ...one, ...here("2026-12-06T20:00:00Z"), second: "downloading", percent, left: "Another copy. About 6 minutes left.", ...more });
  for (const percent of [60, 100]) {
    see({ ...movie, ...going(percent) });
    await page.pass(8);
    see(second(movie, 4));
    await page.pass(3);
    assert.equal(page.number(), "4%", `the first one was at ${percent}%`);
    see();
    await page.pass(3);
  }
  const better = (percent, coming) => second(show, percent, { episodes: { done: 0, coming, missing: coming } }); // loose ones, for a season that you have
  for (const [percent, coming, number] of [[40, 3, "40%"], [10, 2, "40%"], [70, 2, "70%"]]) {
    see(better(percent, coming));
    await page.pass(8);
    assert.equal(page.number(), number);
  }
  see();
  await page.pass(3);
});

test("you add a season while the first one comes in: the title says so", async () => {
  const title = () => page.going.querySelector("h3").textContent;
  see({ ...show, ...going(10), title: "Pioneer One, season 1" });
  await page.pass(1);
  assert.equal(title(), "Pioneer One, season 1");
  see({ ...show, ...going(6), title: "Pioneer One, seasons 1 and 2" });
  assert.equal(title(), "Pioneer One, seasons 1 and 2");
  see();
  await page.pass(3);
});

test("it's ready, and right then you ask for another season: the row goes on with that one", async () => {
  see({ ...show, ...going(90), episodes: { done: 0, coming: 1, missing: 1 } });
  await page.pass(4);
  see({ ...show, ...here("2026-12-08T20:00:00Z") });
  for (let i = 0; i < 40 && page.number() !== "Ready"; i++) await page.pass(0.1); // the last piece takes longer one time than another
  assert.equal(page.number(), "Ready");
  see({ ...show, ...going(20), came: "2026-12-08T20:00:00Z", episodes: { done: 0, coming: 5, missing: 5 } });
  await page.pass(0.5);
  assert.deepEqual([page.going.className, page.words()], ["", "About 6 minutes left."]);
  see();
  await page.pass(20);
});
