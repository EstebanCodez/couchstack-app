// Windows tells you that something can be watched now. Once, and only when something new came in.
import assert from "node:assert/strict";
import { test } from "node:test";
import { startAll } from "../fakes/all.js";
import { minutesAgo, movie, put, show } from "../fakes/world.js";

async function begin(t) {
  t.mock.timers.enable({ apis: ["setInterval"] }); // so a minute takes as long as we want
  const all = await startAll(t);
  const minute = async () => {
    t.mock.timers.tick(60_000);
    await all.quiet();
  };
  return { ...all, minute };
}
const now = { stage: "here", percent: 100, came: minutesAgo(0) };

test("a movie comes in, and nobody has the page open: you hear it once, without a sound", async (t) => {
  const { world, minute } = await begin(t);
  const mine = put(world, movie(world, "Nosferatu"), { wanted: true, stage: "downloading", percent: 40 });
  await minute();
  assert.equal(world.told, undefined);
  Object.assign(mine, now);
  await minute();
  await minute();
  assert.deepEqual(world.told, ["Ready to watch"]);
  assert.deepEqual(world.lastTold, { words: "Nosferatu", isQuiet: true, seenOn: ["/", "/index.html"] });
});

test("Jellyfin needs a minute to find it: then you hear it when you can really watch it", async (t) => {
  const { world, minute } = await begin(t);
  const mine = put(world, movie(world, "Nosferatu"), { wanted: true, stage: "downloading", percent: 40 });
  await minute();
  Object.assign(mine, now, { unseen: true });
  await minute();
  assert.equal(world.told, undefined);
  mine.unseen = false;
  await minute();
  assert.deepEqual(world.told, ["Ready to watch"]);
});

test("it was here before Couchstack started: that's no news", async (t) => {
  const { world, minute } = await begin(t);
  put(world, movie(world, "Nosferatu"), { wanted: true, ...now });
  for (let i = 0; i < 3; i++) await minute();
  assert.equal(world.told, undefined);
});

test("you add it, and it's in before the minute is over: you still hear it, and once", async (t) => {
  const { world, minute } = await begin(t);
  await minute();
  const soon = new Date(Date.now() + 60_000).toISOString(); // Radarr can be on another PC, with a clock that's a minute ahead
  put(world, movie(world, "Nosferatu"), { wanted: true, ...now, came: soon });
  for (let i = 0; i < 3; i++) await minute();
  assert.deepEqual(world.told, ["Ready to watch"]);
});

test("it's in before the minute is over, and Jellyfin needs longer: you hear it when Jellyfin has it", async (t) => {
  const { world, minute } = await begin(t);
  await minute();
  const mine = put(world, movie(world, "Nosferatu"), { wanted: true, ...now, came: new Date().toISOString(), unseen: true });
  await minute();
  assert.equal(world.told, undefined);
  mine.unseen = false;
  await minute();
  assert.deepEqual(world.told, ["Ready to watch"]);
});

test("Couchstack starts while Jellyfin is still looking for something old: that's no news", async (t) => {
  const { world, minute } = await begin(t);
  const mine = put(world, movie(world, "Nosferatu"), { wanted: true, ...now, unseen: true });
  await minute();
  mine.unseen = false;
  await minute();
  assert.equal(world.told, undefined);
});

test("a whole season is one message, and not six. And the next season says that there's more", async (t) => {
  const { world, minute } = await begin(t);
  const mine = put(world, show(world, "Pioneer One"), { wanted: true, seasons: [1], stage: "downloading", percent: 10 });
  await minute();
  Object.assign(mine, { have: 3, came: minutesAgo(1) }); // three of the six are in
  await minute();
  assert.equal(world.told, undefined);
  Object.assign(mine, now);
  await minute();
  assert.deepEqual([world.told, world.lastTold.words], [["Ready to watch"], "Pioneer One, season 1"]);
  Object.assign(mine, { stage: "downloading", percent: 10, have: 5 });
  await minute();
  Object.assign(mine, now, { came: new Date(Date.now() + 1000).toISOString() });
  await minute();
  assert.deepEqual([world.told.length, world.lastTold.words], [2, "More of Pioneer One, season 1"]);
});

test("another copy of what you have: only when it's really in", async (t) => {
  const { world, minute } = await begin(t);
  const other = { stage: "downloading", percent: 40, downloadId: "OTHER", found: minutesAgo(1) };
  const mine = put(world, movie(world, "Nosferatu"), { wanted: true, stage: "here", came: minutesAgo(9000), other });
  await minute();
  delete mine.other; // somebody stopped it
  await minute();
  assert.equal(world.told, undefined);
  mine.other = other;
  await minute();
  delete mine.other;
  mine.came = minutesAgo(0);
  await minute();
  assert.deepEqual([world.told.length, world.lastTold.words], [1, "The other copy of Nosferatu"]);
});

test("that other copy was coming in already when Couchstack started: it still says that it's the other one", async (t) => {
  const { world, minute } = await begin(t);
  const mine = put(world, movie(world, "Nosferatu"), { wanted: true, stage: "here", came: minutesAgo(9000), other: { stage: "downloading", percent: 40, downloadId: "OTHER", found: minutesAgo(1) } });
  await minute();
  delete mine.other;
  mine.came = minutesAgo(0);
  await minute();
  assert.equal(world.lastTold.words, "The other copy of Nosferatu");
});

test("two at once: that's one message, with both names", async (t) => {
  const { world, minute } = await begin(t);
  const both = ["Nosferatu", "Metropolis"].map((title) => put(world, movie(world, title), { wanted: true, stage: "downloading", percent: 40 }));
  await minute();
  for (const one of both) Object.assign(one, now);
  await minute();
  assert.deepEqual(world.told, ["Ready to watch"]);
  assert.match(world.lastTold.words, /^(Nosferatu and Metropolis|Metropolis and Nosferatu)$/);
});

test("Radarr doesn't answer for a minute: it still knows what was coming", async (t) => {
  const { world, minute } = await begin(t);
  const mine = put(world, movie(world, "Nosferatu"), { wanted: true, stage: "downloading", percent: 40 });
  await minute();
  world.moods.radarr = "closed";
  await minute();
  delete world.moods.radarr;
  Object.assign(mine, now);
  await minute();
  assert.deepEqual(world.told, ["Ready to watch"]);
});

test("Jellyfin isn't connected: it's in your library, and that's what it says", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const { world, quiet } = await startAll(t, { without: "jellyfin" });
  const mine = put(world, movie(world, "Nosferatu"), { wanted: true, stage: "downloading", percent: 40 });
  for (const change of [{}, now]) {
    Object.assign(mine, change);
    t.mock.timers.tick(60_000);
    await quiet();
  }
  assert.deepEqual([world.told, world.lastTold.words], [["In your library"], "Nosferatu"]);
});
