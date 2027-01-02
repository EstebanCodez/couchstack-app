// Nobody shares the copy that Radarr or Sonarr picked. After three hours they get another one, and only when that makes sense.
import assert from "node:assert/strict";
import { test } from "node:test";
import { startAll } from "../fakes/all.js";
import { episodeId } from "../fakes/copies.js";
import { minutesAgo, movie, put, show } from "../fakes/world.js";
import { makeStuck } from "../server/stuck.js";

const byItself = (id, extra) => ({ eventType: "grabbed", downloadId: id, sourceTitle: "Nosferatu.1922.OLD", date: minutesAgo(300), data: { releaseSource: "Search" }, ...extra });

async function setUp(t, extra, what = "Nosferatu") {
  const { world } = await startAll(t);
  const item = (what === "Nosferatu" ? movie : show)(world, what);
  const mine = put(world, item, { wanted: true, stage: "downloading", percent: 10, dead: true, ...extra });
  mine.diary ??= [byItself(`PRETEND${mine.id}`)];
  const app = (type) => ({ type, name: type, address: world.addresses[type], key: "pretend-key" });
  const look = makeStuck({ stack: { radarr: app("radarr"), sonarr: app("sonarr"), qbittorrent: app("qbittorrent") }, inTurn: (name, work) => ((world.turn = name), work()), tell: (title) => (world.told ??= []).push(title) });
  const pass = async (minutes) => {
    for (let i = 0; i < minutes; i++) await look();
    return world.stoppedOne;
  };
  return { world, mine, pass };
}

test("nobody shares it: after three hours Radarr gets another one, and never this one again", async (t) => {
  const { world, mine, pass } = await setUp(t);
  assert.equal(await pass(180), undefined);
  assert.deepEqual(await pass(1), { id: mine.id * 10, isGone: true, isBlocked: true, isQuiet: false });
  assert.deepEqual([world.again, world.turn, world.searched, world.told], [["Nosferatu"], "movie 653", 1, ["Nosferatu gets another copy"]]);
});

test("a piece came in after two hours: then it starts counting again", async (t) => {
  const { mine, pass } = await setUp(t);
  await pass(120);
  mine.percent = 11;
  assert.equal(await pass(180), undefined);
  assert.ok(await pass(1));
});

test("more than half of it is in: that one gets a whole day", async (t) => {
  const { pass } = await setUp(t, { percent: 60 });
  assert.equal(await pass(24 * 60), undefined);
  assert.ok(await pass(1));
});

test("there's no other good one: it stays, and the next day it looks again", async (t) => {
  const { world, pass } = await setUp(t);
  const copy = (name, seeders, rejections = []) => ({ name, quality: "WEBDL-1080p", resolution: 1080, gigabytes: 2, seeders, rejections });
  world.copies = [copy("DEAD", 0), copy("BAD", 50, ["WEBDL-1080p is not wanted in profile"])];
  assert.equal(await pass(181 + 24 * 60 - 1), undefined);
  assert.equal(world.searched, 1); // it doesn't bother your sites every minute
  world.copies.push(copy("GOOD", 50, ["Release in queue already meets cutoff: WEBDL-1080p"])); // that's about the one that's stuck
  assert.ok(await pass(1));
});

for (const [why, extra, change] of [
  ["you picked it by hand", { diary: [byItself("PRETEND1", { data: { releaseSource: "InteractiveSearch" } })] }],
  ["Radarr doesn't know how it got there", { diary: [] }],
  ["you told Radarr to stop looking for it", { wanted: false }],
  ["you switched Redownload Failed off", {}, { noRetry: true }],
  ["you told it to go first", { forced: true }],
]) {
  test(`${why}: then it's up to you`, async (t) => {
    const { world, pass } = await setUp(t, extra);
    Object.assign(world, change);
    assert.equal(await pass(400), undefined);
  });
}

test("two movies in one download: then it stays, because the other one may be fine", async (t) => {
  const both = { downloadId: "BOTH", diary: [byItself("BOTH")] };
  const { world, pass } = await setUp(t, both);
  put(world, movie(world, "Metropolis"), { wanted: true, stage: "downloading", percent: 10, dead: true, ...both });
  assert.equal(await pass(400), undefined);
});

test("it's in qBittorrent, and Radarr and Sonarr don't know it: then it's your own", async (t) => {
  const { world, pass } = await setUp(t, { stage: "looking" });
  world.others = [{ hash: "aa", name: "Mine", state: "stalledDL", progress: 0 }];
  assert.equal(await pass(400), undefined);
  assert.equal(world.searched, undefined);
});

test("a whole season, or one episode: it only counts when the other one has it too", async (t) => {
  for (const [number, isThere] of [[3, true], [4, false]]) { // that site has episode 3, and the whole season doesn't count here
    const { world, mine, pass } = await setUp(t, {}, "Pioneer One");
    Object.assign(mine, { seasons: [1], picked: [episodeId(mine, 1, number - 1)] });
    world.copies = [{ name: "E03.1080p.HDTV", quality: "HDTV-1080p", resolution: 1080, gigabytes: 1, seeders: 12, rejections: [], episode: 3 }];
    assert.equal(Boolean(await pass(181)), isThere, `episode ${number}`);
  }
  const { world, pass } = await setUp(t, { seasons: [1] }, "Pioneer One");
  assert.ok(await pass(181));
  assert.equal(world.turn, "show 170551");
});

test("something comes in while it asks your sites: then it stays", async (t) => {
  const { world, mine, pass } = await setUp(t);
  await pass(180);
  world.slowSites = 50;
  const last = pass(1);
  setTimeout(() => (mine.percent = 12), 20);
  assert.equal(await last, undefined);
});

test("three other ones, and still nothing comes in: then it isn't the copy, so it stops", async (t) => {
  const { world, mine, pass } = await setUp(t, { percent: 0 });
  const next = async (i, minutes = 181) => {
    delete world.stoppedOne;
    Object.assign(mine, { stage: "downloading", downloadId: `NEXT${i}`, diary: [byItself(`NEXT${i}`)] });
    return Boolean(await pass(minutes));
  };
  assert.deepEqual([await next(1), await next(2), await next(3), await next(4, 400)], [true, true, true, false]);
  mine.percent = 5; // now something does
  await pass(1);
  assert.equal(await next(4), true);
});

test("the app does this every minute, and only while your VPN is on a good server", { timeout: 60_000 }, async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const { world } = await startAll(t);
  const mine = put(world, movie(world, "Nosferatu"), { wanted: true, stage: "downloading", percent: 10, dead: true });
  mine.diary = [byItself(`PRETEND${mine.id}`)];
  const pass = async (minutes) => {
    for (let i = 0; i < minutes; i++) {
      t.mock.timers.tick(60_000);
      await new Promise((done) => setTimeout(done, 15));
    }
    return world.stoppedOne;
  };
  await pass(100);
  world.vpn = false;
  await pass(30); // these don't count
  Object.assign(world, { vpn: true });
  world.proton.p2p = false;
  await pass(30); // and these don't either
  world.proton.p2p = true;
  assert.equal(await pass(60), undefined);
  assert.ok(await pass(40));
});
