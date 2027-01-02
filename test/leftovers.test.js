// Downloads that stay behind with nothing new in them. This throws things away, so most of these tests are about when it doesn't.
import assert from "node:assert/strict";
import { test } from "node:test";
import { startAll } from "../fakes/all.js";
import { connectAll } from "../fakes/settings.js";
import { minutesAgo, movie, put, show } from "../fakes/world.js";
import { makeLeftovers } from "../server/leftovers.js";

const refused = "Not an upgrade for existing movie file. Existing quality: Bluray-1080p. New Quality WEBDL-1080p.";
const isIn = "Episode file already imported at 01/02/2027 17:42:06";
const isShort = "One or more episodes expected in this release were not imported or missing from the release";

async function begin(t) {
  const all = await startAll(t);
  const { world } = all;
  connectAll(world);
  const app = (type) => ({ type, name: type, address: world.addresses[type], key: "pretend-key" });
  const stack = { radarr: app("radarr"), sonarr: app("sonarr"), qbittorrent: app("qbittorrent") };
  const turns = [];
  const clear = makeLeftovers({ stack, inTurn: async (name, work) => (turns.push(name), await world.meanwhile?.(), work()) });
  return { ...all, turns, stack, clear: async () => (await clear(), world.stoppedOne) };
}

// You have a good copy, and Radarr got another one. It's in, and Radarr doesn't want it.
async function withMovie(t, extra, more) {
  const all = await begin(t);
  const other = { stage: "moving", state: "importPending", percent: 100, said: refused, shared: 5, downloadId: "OTHER", source: "Search", found: minutesAgo(30), ...extra };
  const mine = put(all.world, movie(all.world, "Nosferatu"), { wanted: true, stage: "here", other, ...more });
  return { ...all, mine };
}

// A season of six. Five are in, and the last one wasn't in there.
async function withSeason(t, extra) {
  const all = await begin(t);
  const grab = { eventType: "grabbed", downloadId: "SEASON", date: minutesAgo(30), data: { releaseSource: "Search" } };
  const mine = put(all.world, show(all.world, "Pioneer One"), { wanted: true, seasons: [1], stage: "moving", state: "importBlocked", percent: 100, have: 5, said: [isShort, ...Array(5).fill(isIn)], shared: 5, downloadId: "SEASON", diary: [grab], ...extra });
  return { ...all, mine };
}

test("a movie that Radarr doesn't want, because yours is better: after the second look it's gone, and it doesn't get another one", async (t) => {
  const { world, clear, turns, mine } = await withMovie(t);
  assert.equal(await clear(), undefined); // it can still be busy with it
  assert.deepEqual(await clear(), { id: mine.id * 10 + 1, isGone: true, isBlocked: true, isQuiet: true });
  assert.deepEqual([turns, world.again, mine.stage], [["movie 653"], undefined, "here"]);
});

test("a season that misses an episode: it goes, and Sonarr looks for the one that's missing", async (t) => {
  const { world, clear, turns } = await withSeason(t);
  assert.equal(await clear(), undefined);
  const { isGone, isBlocked, isQuiet } = await clear();
  assert.deepEqual([isGone, isBlocked, isQuiet, turns, world.again], [true, true, false, ["show 170551"], ["Pioneer One"]]);
});

test("you have that last one by now, or you don't want it anymore: then nobody has to look for it", async (t) => {
  for (const extra of [{ have: 6 }, { wanted: false }]) {
    const { clear } = await withSeason(t, extra);
    await clear();
    assert.equal((await clear()).isQuiet, true);
  }
});

test("you picked that season by hand, and all that was in it is here: it goes too", async (t) => {
  const { clear, mine } = await withSeason(t);
  mine.diary[0].data.releaseSource = "InteractiveSearch";
  await clear();
  assert.ok(await clear());
});

for (const [why, extra, more] of [
  ["it's done sharing, and you let it go on", { goesOn: true }],
  ["you stopped it yourself, so it isn't done sharing", { shared: 2 }],
  ["you picked it by hand, and it didn't go in", { source: "InteractiveSearch" }],
  ["there's a file in it that Radarr can't place", { said: [refused, "Unable to parse file"] }],
  ["it says nothing about it", { said: undefined }],
  ["the drive is full, so it can still go in", { said: "Not enough free space" }],
  ["it's going in right now", { state: "importing" }],
  ["your library is in there", { place: "C:\\data" }],
  ["you don't have that movie", { stage: undefined }, { stage: "moving", state: "importPending", percent: 100, said: refused, shared: 5, downloadId: "MINE", diary: [{ eventType: "grabbed", downloadId: "MINE", date: minutesAgo(9), data: {} }] }],
]) {
  test(`${why}: then it stays`, async (t) => {
    const { clear } = await withMovie(t, extra, more);
    for (let i = 0; i < 4; i++) assert.equal(await clear(), undefined);
  });
}

test("there's another movie in it, it's in your library folder, or you want to keep finished downloads: then it stays", async (t) => {
  const first = await withMovie(t);
  put(first.world, movie(first.world, "Metropolis"), { wanted: true, pack: "OTHER" });
  const second = await withMovie(t);
  second.world.setup.radarr.links.find((one) => one.implementation === "QBittorrent").removeCompletedDownloads = false;
  const third = await withMovie(t);
  third.mine.other.place = `${third.world.setup.radarr.folders[0]}\\Nosferatu.1922.1080p`;
  for (const { clear } of [first, second, third]) for (let i = 0; i < 4; i++) assert.equal(await clear(), undefined);
});

test("nothing of that season is here, or Sonarr doesn't know where it came from: then it stays", async (t) => {
  for (const extra of [{ have: 0 }, { diary: [] }]) {
    const { clear } = await withSeason(t, extra);
    for (let i = 0; i < 4; i++) assert.equal(await clear(), undefined);
  }
});

test("you threw your own copy away while it waited for its turn: then this is the only one left, so it stays", async (t) => {
  const { world, mine, clear } = await withMovie(t);
  await clear();
  world.meanwhile = () => (mine.stage = "looking");
  assert.equal(await clear(), undefined);
});

test("Radarr is closed: Sonarr's leftovers still go", async (t) => {
  const { world, clear } = await withSeason(t);
  world.moods.radarr = "closed";
  await clear();
  assert.ok(await clear());
});

test("the app does this by itself, once a minute", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const { world } = await withMovie(t);
  for (let i = 0; i < 2; i++) {
    assert.equal(world.stoppedOne, undefined);
    t.mock.timers.tick(60_000);
    await new Promise((done) => setTimeout(done, 300));
  }
  assert.ok(world.stoppedOne);
});
