// Throwing something away. This one deletes real files, so it gets the most tests.
import assert from "node:assert/strict";
import test from "node:test";
import { startAll } from "../fakes/all.js";
import { torrentsOf } from "../fakes/shelf.js";
import { minutesAgo, movie, put, show } from "../fakes/world.js";
import * as library from "../server/library.js";

const { bringBack } = library;
const GB = 1024 ** 3;
const nosferatu = { kind: "movie", number: 653 };
const pioneer = { kind: "show", number: 170551 };
const here = (world, extra) => put(world, movie(world, "Nosferatu"), { wanted: true, stage: "here", ...extra });
const states = (world) => Object.fromEntries(torrentsOf(world).map(({ hash, state }) => [hash, state]));

test("remove a movie: the file, the download and its place on the list", async (t) => {
  const { ask, world } = await startAll(t);
  here(world);
  put(world, movie(world, "Metropolis"), { wanted: true, stage: "here" });
  world.others = [{ hash: "abc", state: "uploading" }]; // yours, from somewhere else
  world.isWindows = true; // then Radarr can only delete it once qBittorrent has stopped
  world.stopped = ["pretend2"];
  const { number, answer } = await ask("/api/remove", nosferatu);
  assert.equal(number, 200, answer.error);
  assert.equal(answer.words, "Nosferatu was deleted. That freed up 8 GB.");
  assert.deepEqual(world.list.map((item) => item.title), ["Metropolis"]);
  assert.deepEqual([world.removed.withFolder, world.removed.excluded, world.refreshed], [true, true, true]);
  assert.deepEqual(world.thrownOut, ["pretend1"], "with its files, or the space doesn't come back");
  assert.deepEqual(states(world), { abc: "uploading", pretend2: "stoppedUP" }, "nobody else's download may go");
  assert.equal(world.askedRadarr, true, "or you can't add it again for a minute");
});

test("remove a show: all of its episodes", async (t) => {
  const { ask, world } = await startAll(t);
  put(world, show(world, "Pioneer One"), { wanted: true, seasons: [1], stage: "here" });
  assert.equal((await ask("/api/remove", pioneer)).answer.words, "Pioneer One was deleted. That freed up 7.2 GB.");
  assert.deepEqual([world.list, torrentsOf(world)], [[], []]);
  assert.equal(world.askedSonarr, true);
});

test("a new version waits for a Delete that's halfway, and not for one that never started", async (t) => {
  const { ask, world } = await startAll(t);
  here(world);
  const after = async (change) => {
    Object.assign(world, { locked: false, trips: undefined, ...change });
    await ask("/api/remove", nosferatu);
    return library.isHalfGone();
  };
  assert.equal(await after({ trips: "PUT /api/v3/movie/editor" }), false);
  assert.equal(await after({ locked: true }), false); // somebody is watching it
  assert.equal(await after({ trips: "POST /api/v2/torrents/stop" }), false);
  assert.equal(await after({ trips: "POST /api/v2/torrents/delete" }), true); // the file is gone, and the download isn't
  assert.equal(await after({ trips: "PUT /api/v3/movie/editor" }), true, "it was halfway already");
  assert.equal(await after({}), false);
});

test("somebody is watching it: nothing goes, and everything is back the way it was", async (t) => {
  const { ask, world } = await startAll(t);
  const item = here(world);
  world.locked = true;
  const { number, answer } = await ask("/api/remove", nosferatu);
  assert.equal(number, 502);
  assert.match(answer.error, /^Radarr can't delete it. If somebody is watching it/);
  assert.equal(item.wanted, true);
  assert.equal(item.stage, "here");
  assert.deepEqual(states(world), { pretend1: "stalledUP" });

  // Did you stop that download yourself, and switch the movie off? Then that stays so.
  Object.assign(world, { stopped: ["pretend1"] });
  item.wanted = false;
  await ask("/api/remove", nosferatu);
  assert.equal(item.wanted, false);
  assert.deepEqual(states(world), { pretend1: "stoppedUP" });
});

test("qBittorrent is closed: it stops before anything happened", async (t) => {
  for (const mood of ["closed", "newkey"]) {
    const { ask, world } = await startAll(t);
    const item = here(world);
    world.moods.qbittorrent = mood;
    assert.match((await ask("/api/remove", nosferatu)).answer.error, /^qBittorrent /);
    assert.deepEqual([item.stage, item.wanted], ["here", true]);
  }
});

// Your PC can crash halfway, or an app can. Whatever step that is at, pressing Remove again finishes the job.
test("it goes wrong halfway: nothing downloads again, and Remove again finishes it", async (t) => {
  const steps = [
    "GET /api/v3/movie", "GET /api/v3/moviefile", "GET /api/v3/history/movie", "GET /api/v3/history", "GET /api/v3/rootfolder",
    "GET /api/v3/config/mediamanagement", "GET /api/v2/torrents/info", "POST /api/v2/torrents/stop", "PUT /api/v3/movie/editor",
    "DELETE /api/v3/moviefile/bulk", "POST /api/v2/torrents/delete", "DELETE /api/v3/movie/1",
  ];
  for (const step of steps) {
    const { ask, world } = await startAll(t);
    const item = here(world);
    world.trips = step;
    assert.notEqual((await ask("/api/remove", nosferatu)).number, 200, step);
    assert.equal(world.list.length, 1, `${step}: it has to stay on the list, or you can't try again`);
    assert.ok(item.stage === "here" || !item.wanted, `${step}: the file is gone and Radarr still looks for it`);
    const { answer } = await ask("/api/library");
    if (!step.startsWith("GET")) assert.deepEqual(answer.items.map((one) => one.size), step === "GET /api/v3/movie" ? [] : ["8 GB"], `${step}: it left the page, so there's no button anymore`);
    delete world.trips;
    const again = await ask("/api/remove", nosferatu);
    assert.equal(again.answer.words, "Nosferatu was deleted. That freed up 8 GB.", step);
    assert.deepEqual([world.list, torrentsOf(world)], [[], []], step);
  }
});

test("Jellyfin is closed: it's still gone", async (t) => {
  const { ask, world } = await startAll(t);
  here(world);
  world.moods.jellyfin = "closed";
  assert.equal((await ask("/api/remove", nosferatu)).number, 200);
  assert.equal(world.list.length, 0);
});

test("one download with two movies in it stays until you remove the last one", async (t) => {
  const { ask, world } = await startAll(t);
  here(world, { pack: "THREE" });
  world.isWindows = true;
  put(world, movie(world, "Metropolis"), { wanted: true, stage: "here", pack: "THREE" });
  assert.match((await ask("/api/remove", nosferatu)).answer.words, /^Nosferatu was deleted from your library. Its download contains more than this/);
  assert.deepEqual(states(world), { three: "stalledUP" });
  assert.match((await ask("/api/remove", { kind: "movie", number: 19 })).answer.words, /freed up 8 GB/);
  assert.deepEqual(states(world), {});
});

test("a movie that has your whole library as its folder doesn't take the rest along", async (t) => {
  const folders = {
    "C:\\data\\media\\movies": false, "c:/data/media/movies/": false, "C:\\data\\media": false, "D:\\somewhere\\Nosferatu": false,
    "C:\\data\\media\\movies2\\Nosferatu": false, "c:/data/media/movies/Nosferatu": true,
  };
  for (const [path, isItsOwn] of Object.entries(folders)) {
    const { ask, world } = await startAll(t);
    here(world, { path });
    assert.equal((await ask("/api/remove", nosferatu)).number, 200);
    assert.equal(world.removed.withFolder, isItsOwn, path);
  }
});

test("qBittorrent needs a moment to let go", async (t) => {
  const { ask, world } = await startAll(t);
  here(world);
  world.letsGoLater = [true];
  assert.equal((await ask("/api/remove", nosferatu)).answer.words, "Nosferatu was deleted. That freed up 8 GB.");
});

test("a show that's half gone doesn't download again, and it says so", async (t) => {
  const { ask, world } = await startAll(t);
  const item = put(world, show(world, "Pioneer One"), { wanted: true, seasons: [1], stage: "here" });
  world.partly = 2;
  const { answer } = await ask("/api/remove", pioneer);
  assert.match(answer.error, /^2 of the 6 files are gone, and Sonarr can't delete the rest/);
  assert.equal(item.wanted, false);
  assert.deepEqual(states(world), { pretend1: "stoppedUP" });
  delete world.partly;
  assert.equal((await ask("/api/remove", pioneer)).number, 200);
});

test("two shows in one download, and the other one has a lot of episodes", async (t) => {
  const { ask, world } = await startAll(t);
  put(world, show(world, "Pioneer One"), { wanted: true, seasons: [1], stage: "here", pack: "TWO" });
  put(world, show(world, "The Phantom Empire"), { wanted: true, seasons: [1], stage: "here", pack: "TWO" });
  assert.match((await ask("/api/remove", pioneer)).answer.words, /stays in qBittorrent/);
  // And the last two at the same moment: then one of them really is the last.
  put(world, show(world, "Pioneer One"), { wanted: true, seasons: [1], stage: "here", pack: "TWO" });
  await Promise.all([ask("/api/remove", pioneer), ask("/api/remove", { kind: "show", number: 135911 })]);
  assert.deepEqual([world.list, torrentsOf(world)], [[], []]);
});

test("we don't know where it came from: don't promise the space", async (t) => {
  const { ask, world } = await startAll(t);
  here(world, { byHand: true });
  world.network.torrent_content_remove_option = "MoveToTrash"; // that's only for what qBittorrent deletes
  assert.match((await ask("/api/remove", nosferatu)).answer.words, /^Nosferatu was deleted. Radarr doesn't know which download it came from/);
  const other = await startAll(t, { without: "qbittorrent" });
  here(other.world);
  assert.match((await other.ask("/api/remove", nosferatu)).answer.words, /qBittorrent isn't connected/);
});

test("there's a recycle bin: then you don't have the space back yet", async (t) => {
  const { ask, world } = await startAll(t);
  here(world);
  world.setup.radarr.bin = "C:\\bin";
  assert.match((await ask("/api/remove", nosferatu)).answer.words, /It's in Radarr's recycle bin now, so you get the 8 GB back when/);
  here(world);
  world.setup.radarr.bin = "";
  world.thrownOut = [];
  world.network.torrent_content_remove_option = "MoveToTrash";
  assert.match((await ask("/api/remove", nosferatu)).answer.words, /your PC's Recycle Bin/);
});

test("two clicks, or something that isn't there", async (t) => {
  const { ask, world } = await startAll(t);
  here(world);
  const both = await Promise.all([ask("/api/remove", nosferatu), ask("/api/remove", nosferatu)]);
  assert.deepEqual(both.map((one) => one.number).sort(), [200, 400]);
  here(world);
  for (const odd of [{}, { kind: "toString", number: 1 }, { kind: "movie" }, { kind: "movie", number: "653" }]) {
    assert.equal((await ask("/api/remove", odd)).number, 400, JSON.stringify(odd));
  }
  assert.equal(world.list.length, 1);
});

test("it isn't here yet: then there's no size to talk about", async (t) => {
  const { ask, world } = await startAll(t);
  put(world, movie(world, "Nosferatu"), { wanted: true });
  assert.equal((await ask("/api/remove", nosferatu)).answer.words, "Nosferatu was deleted.");
});

test("you want a show back that you threw away: Sonarr gets a push once it's in, and only once", async (t) => {
  const { ask, world, apps } = await startAll(t);
  const stack = Object.fromEntries(apps.map((app) => [app.type, { ...app, key: "pretend-key" }]));
  put(world, show(world, "Pioneer One"), { wanted: true, seasons: [1], stage: "here", pack: "BACK" });
  await ask("/api/remove", pioneer);
  await bringBack(stack);
  assert.equal(world.scanned, undefined, "it's gone, so there's nothing to look at");
  world.others = [{ hash: "back", state: "downloading", progress: 0.4, content_path: "C:\\data\\downloads\\P" }];
  await bringBack(stack);
  assert.equal(world.scanned, undefined, "not in yet");
  world.others[0].progress = 1;
  await bringBack(stack);
  assert.deepEqual([world.scanned.path, world.scanned.downloadClientId], ["C:\\data\\downloads\\P", "BACK"]);
  delete world.scanned;
  await bringBack(stack);
  assert.equal(world.scanned, undefined);
});

test("you want a show back that you threw away, and it's coming in: you see that, also when Sonarr doesn't", async (t) => {
  const { ask, world } = await startAll(t);
  const mine = () => put(world, show(world, "Pioneer One"), { wanted: true, seasons: [1], pack: "AGAIN", looked: new Date(Date.now() - 20 * 60_000).toISOString() });
  Object.assign(mine(), { stage: "here" });
  await ask("/api/remove", pioneer);
  mine();
  const row = async () => {
    const { words, percent } = (await ask("/api/status")).answer.asked[0];
    return [words, percent];
  };
  assert.deepEqual(await row(), ["No good download found.", undefined]);
  const torrent = { hash: "again", state: "downloading", progress: 0.4, size: 100, amount_left: 60, eta: 360, last_activity: Date.now() / 1000, content_path: "C:\\data\\downloads\\P" };
  world.others = [torrent];
  assert.deepEqual(await row(), ["Downloading, 40%. About 6 minutes left.", 40]);
  world.moods.qbittorrent = "closed";
  assert.deepEqual(await row(), ["Waiting for qBittorrent to answer.", undefined]); // and not that it's in
  delete world.moods.qbittorrent;
  world.others = [{ ...torrent, state: "stalledUP", progress: 1, amount_left: 0 }];
  assert.deepEqual(await row(), ["Moving to your library.", 100]);
  await ask("/api/hurry", { kind: "show" }); // your page sees that, and tells us
  assert.equal(world.scanned?.downloadClientId, "AGAIN");
});

test("you want it back, it's coming in, and then you delete it in qBittorrent: it doesn't say that it's moving", async (t) => {
  const { ask, world } = await startAll(t);
  const mine = () => put(world, show(world, "Pioneer One"), { wanted: true, seasons: [1], stage: "here", downloadId: "GONEAGAIN" });
  mine();
  await ask("/api/remove", pioneer);
  Object.assign(mine(), { stage: undefined, looked: minutesAgo(20) });
  const words = async () => (await ask("/api/status")).answer.asked[0].words;
  world.others = [{ hash: "goneagain", state: "downloading", progress: 0.4, size: 100, amount_left: 60, eta: 360, last_activity: Date.now() / 1000 }];
  assert.match(await words(), /^Downloading, 40%/);
  world.others = [];
  assert.equal(await words(), "It's not in qBittorrent anymore.");
  const now = Date.now();
  t.mock.timers.enable({ apis: ["Date"], now: now + 100_000 });
  assert.equal(await words(), "It's not in qBittorrent anymore.");
  t.mock.timers.setTime(now + 130_000);
  assert.equal(await words(), "No good download found.");
  assert.equal(await words(), "No good download found.");
});

test("Sonarr doesn't take the push: then the next look gives it another one", async (t) => {
  const { ask, world } = await startAll(t);
  put(world, show(world, "Pioneer One"), { wanted: true, seasons: [1], stage: "here", downloadId: "TWICE" });
  await ask("/api/remove", pioneer);
  const app = (type) => ({ type, name: type, address: world.addresses[type], key: "pretend-key" });
  const look = () => bringBack({ sonarr: app("sonarr"), qbittorrent: app("qbittorrent") });
  const done = { hash: "twice", state: "stalledUP", progress: 1, content_path: "C:\\data\\downloads\\P" };
  world.others = [{ ...done, state: "moving" }]; // qBittorrent is still bringing it to the right folder
  await look();
  assert.equal(world.scanned, undefined);
  world.others = [done];
  world.hiccup = "POST /api/v3/command";
  await assert.rejects(look());
  assert.equal(world.scanned, undefined);
  await Promise.all([look(), look()]);
  assert.equal(world.scanned.downloadClientId, "TWICE");
  world.scanned = undefined;
  await look();
  assert.equal(world.scanned, undefined, "once it took it, that's it");
});

test("a download with two movies goes on when Delete only works the second time. One you stopped yourself doesn't", async (t) => {
  const { ask, world } = await startAll(t);
  const both = () => {
    world.list = [];
    here(world, { downloadId: "BOTH" });
    put(world, movie(world, "Night of the Living Dead"), { wanted: true, stage: "here", downloadId: "BOTH" });
  };
  both();
  world.hiccup = "POST /api/v2/torrents/start";
  assert.equal((await ask("/api/remove", nosferatu)).number, 502);
  assert.deepEqual(states(world), { both: "stoppedUP" });
  assert.equal((await ask("/api/remove", nosferatu)).number, 200);
  assert.deepEqual(states(world), { both: "stalledUP" });
  both();
  world.stopped = ["both"];
  await ask("/api/remove", nosferatu);
  assert.deepEqual(states(world), { both: "stoppedUP" });
});

test("Radarr did take it off its list, and we never heard it: then there's nothing left to finish", async (t) => {
  const { ask, world } = await startAll(t);
  const mine = here(world);
  world.trips = `DELETE /api/v3/movie/${mine.id}`;
  await ask("/api/remove", nosferatu);
  assert.equal(library.isHalfGone(), true);
  world.list = [];
  assert.match((await ask("/api/remove", nosferatu)).answer.error, /^It isn't in Radarr anymore/);
  assert.equal(library.isHalfGone(), false);
});
