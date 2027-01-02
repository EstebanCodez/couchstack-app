// What you picked gets into your library, also when Radarr or Sonarr wouldn't do that.
import assert from "node:assert/strict";
import test from "node:test";
import { startAll } from "../fakes/all.js";
import { movie, minutesAgo, put, show } from "../fakes/world.js";
import { makePicked } from "../server/picked.js";

const nosferatu = { kind: "movie", number: 653 };
const pioneer = { kind: "show", number: 170551 };

async function begin(t, extra, options) {
  const all = await startAll(t, options);
  const { world, ask } = all;
  const mine = put(world, movie(world, "Nosferatu"), { wanted: true, ...extra });
  const look = (more) => ask("/api/copies", { ...nosferatu, ...more });
  const pick = async (name, what = nosferatu) => {
    const { answer } = await ask("/api/copies", what);
    const one = answer.copies.find((copy) => copy.name.includes(name));
    return ask("/api/pick", { ...what, season: answer.season, list: answer.list, id: one.id });
  };
  const row = async () => (await ask("/api/status")).answer.asked[0];
  const app = (type) => ({ type, name: type, address: world.addresses[type], key: "pretend-key" });
  const finish = makePicked({ radarr: app("radarr"), sonarr: app("sonarr"), qbittorrent: app("qbittorrent") });
  return { ...all, mine, look, pick, row, finish };
}
const addShow = (world, extra) => put(world, show(world, "Pioneer One"), { wanted: true, seasons: [1], ...extra });

test("a smaller one that you picked goes in, also when Radarr doesn't like it", async (t) => {
  const { pick, finish, row, mine } = await begin(t, { stage: "here" });
  await pick("SMALLER");
  Object.assign(mine.other, { stage: "moving", percent: 100, state: "importPending", said: "Not an upgrade for existing movie file. Existing quality: WEBDL-1080p. New Quality Bluray-720p." });
  assert.equal((await row()).words, "Ready. The copy you picked is downloading.", "not something about a copy that's no better");
  await finish();
  assert.equal((await row()).words, "Ready.");
  assert.equal(mine.other, undefined);
  assert.equal(mine.lines, 720);
});

for (const [why, change] of [
  ["Radarr found it by itself", { source: "Rss" }],
  ["something else is wrong with it too", { said: "Sample" }],
]) {
  test(`${why}: then we don't push it in`, async (t) => {
    const { pick, finish, mine } = await begin(t, { stage: "here" });
    await pick("SMALLER");
    Object.assign(mine.other, { stage: "moving", state: "importBlocked", said: "Not an upgrade for existing movie file.", ...change });
    await finish();
    assert.ok(mine.other);
  });
}

test("you picked another one after it: then the first one doesn't go in anymore", async (t) => {
  const { pick, finish, mine } = await begin(t, { stage: "here" });
  await pick("SMALLER");
  Object.assign(mine.other, { stage: "moving", state: "importPending", said: "Not an upgrade for existing movie file.", found: minutesAgo(9) });
  mine.diary = [{ eventType: "grabbed", date: minutesAgo(1), downloadId: "LATER", data: { releaseSource: "InteractiveSearch" } }];
  await finish();
  assert.ok(mine.other);
});

test("it says no every time? Then we stop after five", async (t) => {
  const { pick, finish, mine } = await begin(t, { stage: "here" });
  await pick("SMALLER");
  const again = { ...mine.other, stage: "moving", state: "importPending", said: "Not an upgrade for existing movie file.", downloadId: "NEVER" };
  for (let i = 0; i < 6; i++) {
    mine.other = { ...again };
    await finish();
  }
  assert.ok(mine.other, "the sixth time it stays");
});

test("a season that Sonarr doesn't like goes in when you picked it", async (t) => {
  const { world, pick, finish } = await begin(t);
  const mine = addShow(world, { stage: "here" });
  await pick("SMALL", pioneer);
  Object.assign(mine.other, { stage: "moving", state: "importPending", said: "Not an upgrade for existing episode file(s). Existing quality: WEBDL-1080p. New Quality WEBDL-720p." });
  await finish();
  assert.equal(mine.lines, 720);
});

test("a copy that you had before isn't in Sonarr's queue. You still see it come in, and it still gets on your drive", async (t) => {
  const { ask, world, pick, finish } = await begin(t);
  const mine = addShow(world, { stage: "here" });
  world.hadBefore = true;
  await pick("SMALL", pioneer);
  mine.other.percent = 40;
  const row = async () => (await ask("/api/status")).answer.asked.find((one) => one.kind === "show");
  assert.match((await row()).words, /^Ready\. Other copy: Downloading, 40%\./);
  world.vpn = false;
  assert.match((await row()).words, /Paused at 40%\. Waiting for your VPN\.$/);
  world.vpn = true;
  await finish();
  assert.equal(mine.lines, undefined, "it isn't all in yet");
  mine.other.percent = 100;
  assert.match((await row()).words, /^Ready\. (The copy you picked is downloading|Other copy: Moving to your library)\.$/);
  await finish();
  assert.equal(mine.lines, 720);
  assert.equal((await row()).words, "Ready.");
});

test("a \"making of\" next to the movie stays out of your library", async (t) => {
  const { world, pick, finish, mine } = await begin(t, { stage: "here" });
  await pick("SMALLER");
  Object.assign(mine.other, { stage: "moving", state: "importPending", said: "Not an upgrade for existing movie file." });
  await finish();
  assert.equal(world.putIn.length, 1);
  assert.match(world.putIn[0].path, /SMALLER/);
});

for (const [why, line] of [
  ["you told Radarr to leave it", { eventType: "downloadIgnored" }],
  ["it failed", { eventType: "downloadFailed" }],
  ["it's in already", { eventType: "downloadFolderImported" }],
]) {
  test(`${why}: then we stay out of it, and don't look at it every time`, async (t) => {
    const { world, pick, finish, mine } = await begin(t, { stage: "here" });
    await pick("SMALLER");
    Object.assign(mine.other, { stage: "moving", state: "importPending", said: "Not an upgrade for existing movie file." });
    mine.diary = [{ ...line, date: new Date(Date.now() + 1000).toISOString(), downloadId: mine.other.downloadId }];
    for (let i = 0; i < 3; i++) await finish();
    assert.ok(mine.other);
    assert.equal(world.scans, undefined);
  });
}

test("something you picked a month ago is over", async (t) => {
  const { pick, finish, mine } = await begin(t, { stage: "here" });
  await pick("SMALLER");
  Object.assign(mine.other, { stage: "moving", state: "importPending", said: "Not an upgrade for existing movie file.", found: minutesAgo(43_200) });
  await finish();
  assert.ok(mine.other);
});

test("Radarr finds one by itself after you picked: yours still goes in", async (t) => {
  const { pick, finish, mine } = await begin(t, { stage: "here" });
  await pick("SMALLER");
  Object.assign(mine.other, { stage: "moving", state: "importPending", said: "Not an upgrade for existing movie file." });
  mine.diary = [{ eventType: "grabbed", date: new Date(Date.now() + 1000).toISOString(), downloadId: "ITS-OWN", data: { releaseSource: "Rss" } }];
  await finish();
  assert.equal(mine.lines, 720);
});

test("Sonarr is still putting a big season in: we don't ask for it twice", async (t) => {
  const { world, pick, finish } = await begin(t);
  const mine = addShow(world, { stage: "here" });
  await pick("SMALL", pioneer);
  Object.assign(mine.other, { stage: "moving", state: "importPending", said: "Not an upgrade for existing episode file(s)." });
  world.isImporting = true;
  for (let i = 0; i < 7; i++) await finish();
  assert.equal(world.scans, undefined);
  world.isImporting = false;
  await finish();
  assert.equal(mine.lines, 720, "and those seven times don't count as a try");
});

test("Couchstack starts again while a season that you had before comes in: you still see how far it is", async (t) => {
  const { world, pick, ask, restart } = await begin(t);
  const mine = addShow(world, { stage: "here" });
  world.hadBefore = true;
  await pick("SMALL", pioneer);
  mine.other.percent = 40;
  await restart();
  await new Promise((done) => setTimeout(done, 100));
  const row = async () => (await ask("/api/status")).answer.asked.find((one) => one.kind === "show").words;
  assert.match(await row(), /Other copy: Downloading, 40%/);
  delete mine.other;
  await restart();
  await new Promise((done) => setTimeout(done, 100));
  assert.equal(await row(), "Ready.");
});

test("a smaller one that you picked is on its way until it's in, also when Radarr doesn't like it", async (t) => {
  const { world, pick, finish, row, mine } = await begin(t, { stage: "here", came: minutesAgo(90) });
  const look = async () => {
    const { words, second, percent, isLost } = await row();
    return [words, second, percent, isLost];
  };
  await pick("SMALLER");
  Object.assign(mine.other, { stage: "downloading", percent: 40 });
  assert.deepEqual((await look()).slice(1), ["downloading", 40, undefined]);
  world.moods.qbittorrent = "closed"; // it misses one answer
  assert.deepEqual(await look(), ["Ready. Other copy: Waiting for qBittorrent to answer.", "stuck", undefined, true]);
  delete world.moods.qbittorrent;
  const moving = ["Ready. Other copy: Moving to your library.", "waiting", 100, undefined];
  Object.assign(mine.other, { stage: "moving", percent: 100 });
  assert.deepEqual(await look(), moving);
  Object.assign(mine.other, { state: "importPending", said: "Not an upgrade for existing movie file." });
  assert.deepEqual(await look(), moving);
  await finish();
  assert.deepEqual(await look(), ["Ready.", undefined, undefined, undefined]);
});

test("you delete the copy that you picked in qBittorrent: it doesn't say that it's moving after that", async (t) => {
  const { pick, row, mine } = await begin(t, { stage: "here", came: minutesAgo(90) });
  await pick("SMALLER");
  Object.assign(mine.other, { stage: "downloading", percent: 40 });
  assert.match((await row()).words, /^Ready\. Other copy: Downloading, 40%/);
  delete mine.other;
  const isGone = "Ready. Other copy: It's not in qBittorrent anymore.";
  assert.equal((await row()).words, isGone);
  const now = Date.now();
  t.mock.timers.enable({ apis: ["Date"], now: now + 100_000 });
  assert.equal((await row()).words, isGone);
  t.mock.timers.setTime(now + 130_000);
  assert.equal((await row()).words, "Ready.");
});

test("it came in and left qBittorrent while you weren't looking: it's ready", async (t) => {
  const { pick, row, mine } = await begin(t, { stage: "here", came: minutesAgo(90) });
  await pick("SMALLER");
  Object.assign(mine.other, { stage: "downloading", percent: 40 });
  await row();
  delete mine.other;
  mine.came = minutesAgo(0);
  assert.equal((await row()).words, "Ready.");
});

test("a new episode comes in while your season does: the season is still there after that", async (t) => {
  const { ask, world, pick } = await begin(t);
  const mine = addShow(world, { stage: "here", came: minutesAgo(90) });
  world.hadBefore = true;
  await pick("SMALL", pioneer);
  mine.other.percent = 40;
  const row = async () => (await ask("/api/status")).answer.asked.find((one) => one.kind === "show");
  assert.match((await row()).words, /Other copy: Downloading, 40%/);
  Object.assign(mine, { stage: "downloading", percent: 25, have: 5 });
  assert.match((await row()).words, /Downloading, 25%/);
  Object.assign(mine, { stage: "here", have: undefined, came: minutesAgo(0) });
  assert.match((await row()).words, /Other copy: Downloading, 40%/);
});
