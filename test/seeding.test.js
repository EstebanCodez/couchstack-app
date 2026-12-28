// Sharing: when it stops, and going slow while somebody's watching. You always have to get your own speed back.
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { startAll } from "../fakes/all.js";
import { movie, put, show } from "../fakes/world.js";
import { makeSeeding } from "../server/seeding.js";
import { openSettings } from "../server/settings.js";

const slow = 100 * 1024;

// The five pretend apps, and only the part that this file is about. saved is what's on your drive.
async function setUp(t, settings = { goSlow: true, before: null }) {
  const { world, apps } = await startAll(t);
  const stack = Object.fromEntries(apps.map((app) => [app.type, { ...app, key: "pretend-key" }]));
  const saved = [];
  const sharing = makeSeeding({ stack, settings, save: async () => saved.push({ ...settings, limit: world.network.up_limit }) });
  world.network.up_limit = 0;
  return { world, stack, settings, saved, sharing };
}

test("what you share, with real names and how much you gave back", async (t) => {
  const { ask, world } = await startAll(t);
  put(world, movie(world, "Nosferatu"), { wanted: true, stage: "here" });
  put(world, show(world, "Pioneer One"), { wanted: true, seasons: [1], stage: "here" });
  put(world, movie(world, "Metropolis"), { wanted: true, stage: "here" });
  world.stopped = ["pretend3"];
  world.others = [{ hash: "abc", name: "Something.of_mine", state: "uploading", upspeed: 0, uploaded: 0 }];
  const { answer } = await ask("/api/seeding");
  assert.deepEqual(answer.list, [
    { title: "Pioneer One", gave: "2.6 GB" }, { title: "Nosferatu", gave: "1.3 GB" }, { title: "Something of mine", gave: null },
  ]);
  assert.equal(answer.ownRules, 0);
  assert.equal(answer.speed, "2 MB");
  assert.equal(answer.stop, "never");
});

test("Radarr is closed: then you see the names of the downloads", async (t) => {
  const { ask, world } = await startAll(t);
  put(world, movie(world, "Nosferatu"), { wanted: true, stage: "here" });
  world.moods.radarr = "closed";
  assert.equal((await ask("/api/seeding")).answer.list[0].title, "Nosferatu 1080p WEB-DL");
});

test("pick when it stops, and it only stops: it never throws anything away", async (t) => {
  const { ask, world } = await startAll(t);
  Object.assign(world.network, { max_ratio_act: 3, max_inactive_seeding_time_enabled: true, max_inactive_seeding_time: 60 }); // 3 is: delete it, with its files
  for (const [stop, time, ratio] of [["day", 1440, -1], ["week", 10080, -1], ["twoWeeks", 20160, -1], ["month", 43200, -1], ["even", -1, 1], ["never", -1, -1]]) {
    const { answer } = await ask("/api/seeding", { stop });
    assert.equal(answer.stop, stop);
    const { max_seeding_time_enabled: hasTime, max_seeding_time, max_ratio_enabled: hasRatio, max_ratio, max_ratio_act: act } = world.network;
    assert.equal(world.network.max_inactive_seeding_time_enabled, false);
    assert.deepEqual([hasTime, max_seeding_time, hasRatio, max_ratio, act], [time > 0, time, ratio > 0, ratio, 0]);
  }
  assert.equal((await ask("/api/seeding", { stop: "toString" })).number, 400);
});

test("your own rule in qBittorrent stays until you pick another", async (t) => {
  const { ask, world } = await startAll(t);
  const own = [
    { max_ratio_enabled: true, max_ratio: 2, max_ratio_act: 0 },
    { max_ratio_enabled: true, max_ratio: 1, max_seeding_time_enabled: true, max_seeding_time: 10080, max_ratio_act: 0 },
    { max_seeding_time_enabled: true, max_seeding_time: 10080, max_ratio_act: 1 }, // it throws the download out
    { max_inactive_seeding_time_enabled: true, max_inactive_seeding_time: 60 },
  ];
  const plain = { ...world.network };
  for (const rule of own) {
    world.network = { ...plain, ...rule };
    assert.equal((await ask("/api/seeding", { goSlow: false })).answer.stop, "own");
    assert.deepEqual(world.network, { ...plain, ...rule });
  }
});

test("somebody's watching: slow, and your own speed comes back after", async (t) => {
  const { world, saved, settings, sharing } = await setUp(t);
  world.network.up_limit = 5_000_192;
  await sharing.look();
  assert.equal(world.network.up_limit, 5_000_192, "nobody's watching");
  world.watching = true;
  await sharing.look();
  await sharing.look();
  assert.equal(world.network.up_limit, slow);
  assert.deepEqual(saved, [{ goSlow: true, before: 5_000_192, limit: 5_000_192 }], "on your drive first, and only once");
  world.watching = "paused";
  await sharing.look();
  assert.equal(world.network.up_limit, 5_000_192);
  assert.equal(settings.before, null);
});

test("no limit is 0, and that comes back too", async (t) => {
  const { world, sharing } = await setUp(t);
  world.watching = true;
  await sharing.look();
  assert.equal(world.network.up_limit, slow);
  await sharing.giveBack(); // you quit
  assert.equal(world.network.up_limit, 0);
});

test("your own limit is lower than ours: we don't make it faster", async (t) => {
  const { world, settings, sharing } = await setUp(t);
  world.network.up_limit = 50 * 1024;
  world.watching = true;
  await sharing.look();
  assert.equal(world.network.up_limit, 50 * 1024);
  assert.equal(settings.before, null);
});

test("you change the speed yourself while it's slow: we leave that alone", async (t) => {
  const { world, settings, sharing } = await setUp(t);
  world.watching = true;
  await sharing.look();
  world.network.up_limit = 999_424;
  await sharing.look();
  world.watching = false;
  await sharing.look();
  assert.equal(world.network.up_limit, 999_424);
  assert.equal(settings.before, null);
});

test("Jellyfin closes, or you switch it off: you get your speed back", async (t) => {
  for (const what of ["closed", "off"]) {
    const { world, settings, sharing } = await setUp(t);
    world.watching = true;
    await sharing.look();
    assert.equal(world.network.up_limit, slow);
    if (what === "closed") world.moods.jellyfin = "closed";
    else settings.goSlow = false;
    await sharing.look();
    assert.equal(world.network.up_limit, 0, what);
  }
});

test("qBittorrent is closed when the movie ends: it tries again until your speed is back", async (t) => {
  const { world, settings, sharing } = await setUp(t);
  world.watching = true;
  await sharing.look();
  world.watching = false;
  world.moods.qbittorrent = "closed";
  await assert.rejects(sharing.look());
  assert.equal(settings.before, 0, "it still knows");
  delete world.moods.qbittorrent;
  await sharing.look();
  assert.equal(world.network.up_limit, 0);
});

test("the power goes out while it's slow: the next time it opens, your speed comes back", async (t) => {
  const { ask, folder, restart, world } = await startAll(t, { fresh: true });
  await ask("/api/seeding", { goSlow: true }).catch(() => {});
  await writeFile(path.join(folder, "seeding.json"), JSON.stringify({ goSlow: true, before: 2_048_000 }));
  world.network.up_limit = slow;
  await restart();
  const { addresses } = world;
    await ask("/api/connect", { type: "qbittorrent", address: addresses.qbittorrent, key: "pretend-key" });
  await ask("/api/seeding", { goSlow: true }); // the same look as every 15 seconds
  assert.equal(world.network.up_limit, 2_048_000);
  assert.equal(JSON.parse(await readFile(path.join(folder, "seeding.json"), "utf8")).before, null);
});

test("two looks at once don't forget your own speed", async (t) => {
  const { world, sharing } = await setUp(t);
  world.network.up_limit = 1_024_000;
  world.watching = true;
  await Promise.all([sharing.look(), sharing.look(), sharing.look()]);
  world.watching = false;
  await Promise.all([sharing.look(), sharing.giveBack()]);
  assert.equal(world.network.up_limit, 1_024_000);
});

test("without qBittorrent or Jellyfin", async (t) => {
  const none = await startAll(t, { without: "qbittorrent" });
  assert.match((await none.ask("/api/seeding")).answer.error, /^qBittorrent isn't connected yet/);
  const { ask } = await startAll(t, { without: "jellyfin" });
  assert.equal((await ask("/api/seeding", { goSlow: true })).answer.knowsJellyfin, false);
});

test("a download with a rule of its own counts, and one that waits its turn is seeding too", async (t) => {
  const { ask, world } = await startAll(t);
  put(world, movie(world, "Nosferatu"), { wanted: true, stage: "here", goal: 2 });
  world.others = ["queuedUP", "forcedUP", "uploading", "stoppedUP", "downloading"].map((state) => ({ hash: state, name: state, state, upspeed: 0, uploaded: 0 }));
  const { answer } = await ask("/api/seeding");
  assert.equal(answer.ownRules, 1);
  assert.deepEqual(answer.list.map((one) => one.title), ["Nosferatu", "queuedUP", "forcedUP", "uploading"]);
});

test("music doesn't slow it down", async (t) => {
  const { world, sharing } = await setUp(t);
  world.watching = "music";
  await sharing.look();
  assert.equal(world.network.up_limit, 0);
});

test("it only says it's slow when it is", async (t) => {
  const { ask, world } = await startAll(t);
  world.watching = true;
  assert.equal((await ask("/api/seeding", { goSlow: true })).answer.isSlow, true);
  world.turtle = true; // then qBittorrent goes by its other limits
  assert.equal((await ask("/api/seeding")).answer.isSlow, false);
  world.turtle = false;
  world.network.up_limit = 0;
  assert.equal((await ask("/api/seeding")).answer.isSlow, false);
});

test("qBittorrent stops halfway through giving it back: it still knows your speed", async (t) => {
  const { world, stack, settings, sharing } = await setUp(t);
  world.watching = true;
  await sharing.look();
  world.watching = false;
  const real = stack.qbittorrent.address;
  const half = createServer((request, response) => (request.method === "GET" ? response.setHeader("content-type", "application/json").end(`{"up_limit":${slow}}`) : response.writeHead(500).end())).listen(0);
  await once(half, "listening");
  t.after(() => half.close());
  stack.qbittorrent.address = `http://127.0.0.1:${half.address().port}`;
  await assert.rejects(sharing.look());
  assert.equal(settings.before, 0);
  stack.qbittorrent.address = real;
  await sharing.look();
  assert.equal(world.network.up_limit, 0);
});

test("the drive is full: it stays fast, and slows down once there's room", async (t) => {
  const { world, stack } = await setUp(t);
  const settings = { goSlow: true, before: null };
  let isFull = true;
  const sharing = makeSeeding({ stack, settings, save: async () => { if (isFull) throw new Error("full"); } });
  world.watching = true;
  await assert.rejects(sharing.look());
  assert.deepEqual([world.network.up_limit, settings.before], [0, null]);
  isFull = false;
  await sharing.look();
  assert.deepEqual([world.network.up_limit, settings.before], [slow, 0]);
});

test("you quit while Jellyfin is slow to answer: your speed comes back first, and it stays", async (t) => {
  const { world, sharing } = await setUp(t);
  world.watching = true;
  await sharing.look();
  world.moods.jellyfin = "slow";
  const late = sharing.look();
  const start = performance.now();
  await sharing.close();
  assert.ok(performance.now() - start < 1000);
  assert.equal(world.network.up_limit, 0);
  await late;
  world.moods.jellyfin = "ok";
  await sharing.look();
  assert.equal(world.network.up_limit, 0);
});

test("you connect qBittorrent again halfway through a movie: the old one gets its speed back", async (t) => {
  const { ask, world } = await startAll(t);
  world.network.up_limit = 3_072_000;
  world.watching = true;
  await ask("/api/seeding", { goSlow: true });
  assert.equal(world.network.up_limit, slow);
  await ask("/api/connect", { type: "qbittorrent", address: world.addresses.qbittorrent, key: "pretend-key" });
  assert.equal(world.network.up_limit, 3_072_000);
});

test("qBittorrent is closed: then the box didn't change either", async (t) => {
  const { ask, world, folder } = await startAll(t);
  await ask("/api/seeding", { goSlow: false });
  world.moods.qbittorrent = "closed";
  assert.ok((await ask("/api/seeding", { goSlow: true })).answer.error);
  delete world.moods.qbittorrent;
  assert.equal((await ask("/api/seeding")).answer.goSlow, false);
  if (folder) assert.equal((await openSettings(folder)).seeding.goSlow, false);
});

test("half a seeding.json is no problem", async (t) => {
  const folder = await mkdtemp(path.join(tmpdir(), "seeding-"));
  t.after(() => rm(folder, { recursive: true }));
  await writeFile(path.join(folder, "seeding.json"), '{ "goSlow": false }');
  assert.deepEqual((await openSettings(folder)).seeding, { goSlow: false, before: null });
});
