import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import net from "node:net";
import { setTimeout as wait } from "node:timers/promises";
import { startAll } from "../fakes/all.js";
import { put, show } from "../fakes/world.js";

const GB = 1024 ** 3;
const nosferatu = { kind: "movie", number: 653 };
const beyond = { kind: "show", number: 76479, seasons: [2] };

test("a movie you add is on the list and being looked for", async (t) => {
  const { ask, world } = await startAll(t);
  assert.equal((await ask("/api/add", nosferatu)).number, 200);
  assert.equal(world.list[0].title, "Nosferatu");
  assert.equal(world.list[0].wanted, true);
  assert.equal(world.list[0].profile, 4); // HD-1080p

  world.setup.radarr.profiles[1].name = "1080p, small"; // did you give it another name? Then not the one that takes everything
  await ask("/api/add", { kind: "movie", number: 19 });
  assert.equal(world.list[1].profile, 4);

  // An old movie, and Radarr has no date for it? Then it looks right away, or else it would wait forever.
  Object.assign(world.movies.find((movie) => movie.number === 10331), { undated: true });
  await ask("/api/add", { kind: "movie", number: 10331 });
  assert.deepEqual(world.list.map((movie) => movie.from), ["released", "released", "announced"]);
});

test("adding it twice shows Radarr's own reason", async (t) => {
  const { ask, world } = await startAll(t);
  await ask("/api/add", nosferatu);
  const { number, answer } = await ask("/api/add", nosferatu);
  assert.equal(number, 400);
  assert.equal(answer.error, "This movie has already been added");
  assert.equal(world.list.length, 1);
});

test("a movie that won't fit is refused before it's on the list", async (t) => {
  const { ask, world } = await startAll(t);
  world.freeSpace = 3 * GB;
  const { answer } = await ask("/api/add", nosferatu);
  assert.match(answer.error, /^Your C: drive is nearly full: 3 GB left\. Free up \d+ GB to fit this movie\./);
  assert.equal(world.list.length, 0);
});

test("when you do what that sentence says, it fits", async (t) => {
  const { ask, world } = await startAll(t);
  for (const free of [0, 2.2, 3.9]) {
    world.freeSpace = free * GB;
    const { error } = (await ask("/api/add", nosferatu)).answer;
    const short = Number(error.match(/Free up (\d+) GB/)[1]);
    world.freeSpace += short * GB;
    assert.equal((await ask("/api/add", nosferatu)).number, 200, error);
    world.list.length = 0;
  }
});

test("a full drive without a letter, like in a container, or on another one than Windows", async (t) => {
  const { ask, world } = await startAll(t);
  world.freeSpace = 3 * GB;
  const add = async (folder) => {
    world.setup.radarr.folders = [folder];
    return (await ask("/api/add", nosferatu)).answer.error;
  };
  assert.match(await add("d:\\movies"), /^Your D: drive is nearly full: 3 GB left\. Free up/);
  assert.match(await add("/data/movies"), /^The drive with \/data\/movies is nearly full: 3 GB left\./);
});

test("not in a folder that's gone, and not in OneDrive when there's another one", async (t) => {
  const { ask, world } = await startAll(t);
  world.gone = "E:\\movies";
  world.setup.radarr.folders = [world.gone, "C:\\Users\\YOU\\OneDrive\\Movies", "C:\\Not in OneDrive\\Movies"];
  await ask("/api/add", nosferatu);
  assert.equal(world.list[0].folder, "C:\\Not in OneDrive\\Movies"); // you called it that yourself, so go by the start of a name

  world.setup.radarr.folders = [world.gone];
  assert.match((await ask("/api/add", { kind: "movie", number: 19 })).answer.error, /Radarr can't open E:\\movies/);
});

test("two drives: the first one with plenty of room, or else the one with the most", async (t) => {
  const { ask, world } = await startAll(t);
  world.setup.radarr.folders = ["C:\\movies", "D:\\movies"];
  const add = async (number, free) => {
    world.freeIn = { "C:\\movies": free[0] * GB, "D:\\movies": free[1] * GB };
    await ask("/api/add", { kind: "movie", number });
    return world.list.at(-1).folder;
  };
  assert.equal(await add(653, [300, 2000]), "C:\\movies");
  assert.equal(await add(19, [12, 2000]), "D:\\movies");
  assert.equal(await add(964, [40, 60]), "D:\\movies");
});

test("when it can't add something, it says why", async (t) => {
  const { ask, world } = await startAll(t);
  assert.equal((await ask("/api/add", { kind: "movie", number: 1 })).answer.error, "Radarr can't find that movie.");
  assert.equal((await ask("/api/add", { ...beyond, number: 1 })).answer.error, "Sonarr can't find that show.");
  world.setup.radarr.folders = []; // like a brand-new Radarr
  assert.match((await ask("/api/add", nosferatu)).answer.error, /^Radarr has no folder to put this in\. .*(open Setup to fix it\.|Add Root Folder)/);
  assert.equal(world.list.length, 0);
});

test("a mistake in our own code: you get a sentence, and everything else keeps going", async (t) => {
  const { ask, world } = await startAll(t);
  t.mock.method(console, "error", () => {}); // that's where it says what happened
  world.setup.radarr.profiles = []; // nobody thought of that
  const { number, answer } = await ask("/api/add", nosferatu);
  assert.equal(number, 500);
  assert.match(answer.error, /^Something went wrong in /);
  assert.equal((await ask("/api/search?q=nosferatu")).number, 200);
});

test("somebody hangs up halfway: that's not a mistake in our code, so it says nothing about it", async (t) => {
  const { home } = await startAll(t);
  const said = t.mock.method(console, "error", () => {});
  const { host, hostname, port } = new URL(home);
  const line = net.connect(port, hostname);
  line.write(`POST /api/add HTTP/1.1\r\nHost: ${host}\r\nContent-Type: application/json\r\nContent-Length: 900\r\n\r\n{`);
  await wait(100);
  line.destroy();
  await once(line, "close");
  await wait(100);
  assert.equal(said.mock.callCount(), 0);
});

test("a show asks which seasons there are", async (t) => {
  const { ask } = await startAll(t);
  const { answer } = await ask("/api/seasons?show=76479");
  assert.deepEqual(answer, [
    { number: 1, asked: false },
    { number: 2, asked: false },
    { number: 3, asked: false },
  ]);
});

test("a show that's switched off in Sonarr: you can pick its seasons again, and that switches it on", async (t) => {
  const { ask, world } = await startAll(t);
  put(world, show(world, "One Step Beyond"), { wanted: false, seasons: [1, 2] });
  const asked = async () => (await ask("/api/seasons?show=76479")).answer.map((season) => season.asked);
  assert.deepEqual(await asked(), [false, false, false]);
  world.list[0].have = 5; // a few episodes are here
  assert.deepEqual(await asked(), [false, false, false]);
  world.list[0].stage = "here"; // all of them are. Then there's nothing to ask for
  assert.deepEqual(await asked(), [true, true, false]);

  world.list[0].next = "2027-01-05T20:00:00Z"; // there's more to come, and nobody would get it
  assert.deepEqual(await asked(), [false, false, false]);

  world.list[0].stage = undefined;
  await ask("/api/add", beyond);
  assert.equal(world.list[0].wanted, true);
  assert.deepEqual(await asked(), [false, true, false]); // season 1 was on in Sonarr too, but you didn't pick it
});

test("you threw a season away, and Sonarr switched its episodes off: you can ask for it again", async (t) => {
  const { ask, world } = await startAll(t);
  const mine = put(world, show(world, "One Step Beyond"), { wanted: true, seasons: [1, 2], thrownAway: [1] });
  const asked = async () => (await ask("/api/seasons?show=76479")).answer.map((season) => season.asked);
  assert.deepEqual(await asked(), [false, true, false]);
  await ask("/api/add", { ...beyond, seasons: [1] });
  assert.deepEqual(mine.thrownAway, []);
  assert.deepEqual(await asked(), [true, true, false]);
});

test("only the season you picked is wanted, and you can add another later", async (t) => {
  const { ask, world } = await startAll(t);
  show(world, "One Step Beyond").type = "daily"; // Sonarr looks for those by date, so it has to know
  await ask("/api/add", beyond);
  assert.deepEqual(world.list[0].seasons, [2]);
  assert.equal(world.list[0].wanted, true);
  assert.equal(world.list[0].type, "daily");
  assert.equal(world.list[0].nextOnes, "none"); // a season that comes out next year stays off until you pick it

  await ask("/api/add", { ...beyond, seasons: [3] });
  assert.deepEqual(world.list[0].seasons, [2, 3]);
  const { answer } = await ask("/api/seasons?show=76479");
  assert.deepEqual(answer.map((season) => season.asked), [false, true, true]);
});

test("it waits until Sonarr is done with a new show. Before that, your seasons would go off again", async (t) => {
  const { ask, world } = await startAll(t);
  world.isSlow = true;
  await ask("/api/add", beyond);
  assert.equal(world.list[0].addOptions, undefined);
  assert.deepEqual(world.list[0].seasons, [2]);
});

test("a new season without any episodes yet: you can already ask for it", async (t) => {
  const { ask, world } = await startAll(t);
  show(world, "One Step Beyond").episodes.push(0);
  assert.equal((await ask("/api/add", { ...beyond, seasons: [4] })).number, 200);
  assert.deepEqual(world.list[0].seasons, [4]);
});

test("a show that was only just announced, without a single episode: that works too", async (t) => {
  const { ask, world } = await startAll(t);
  show(world, "One Step Beyond").episodes = [0];
  assert.equal((await ask("/api/add", { ...beyond, seasons: [1] })).number, 200);
  assert.deepEqual(world.list[0].seasons, [1]);
});

test("three seasons in one go are one search, or your next show has to wait in line", async (t) => {
  const { ask, world } = await startAll(t);
  await ask("/api/add", { ...beyond, seasons: [1, 2, 3] });
  assert.deepEqual(world.list[0].seasons, [1, 2, 3]);
  assert.equal(world.list[0].times, 1);
});

test("no season picked, nothing added", async (t) => {
  const { ask, world } = await startAll(t);
  const { answer } = await ask("/api/add", { ...beyond, seasons: [] });
  assert.equal(answer.error, "Pick at least one season.");
  assert.equal(world.list.length, 0);
});

test("Sonarr doesn't know how long an episode plays: Add still looks if it fits", async (t) => {
  const { ask, world } = await startAll(t);
  show(world, "One Step Beyond").minutes = 0;
  world.freeSpace = 37 * GB;
  assert.match((await ask("/api/add", beyond)).answer.error, /to fit these episodes/);
});

test("you have nearly all of a season, and it was switched off: only what's missing has to fit", async (t) => {
  const { ask, world } = await startAll(t);
  const mine = put(world, show(world, "One Step Beyond"), { wanted: false, seasons: [2], have: 35 });
  world.freeSpace = 37 * GB; // enough for two of them, and not for 37
  assert.equal((await ask("/api/add", beyond)).number, 200);
  assert.equal(mine.wanted, true);
});

test("more than one season doesn't fit: you can pick fewer. Is the drive nearly full? Then that doesn't help", async (t) => {
  const { ask, world } = await startAll(t);
  const add = async (...seasons) => (await ask("/api/add", { ...beyond, seasons })).answer.error;
  world.freeSpace = 37 * GB;
  assert.match(await add(1, 2, 3), /keep 20 GB free\. Or pick fewer seasons\.$/);
  assert.match(await add(2), /keep 20 GB free\.$/);
  world.freeSpace = 22 * GB;
  assert.match(await add(1, 2, 3), /open Setup to see how\.$/);
});

test("your downloads go to another drive, and that one is full: then it doesn't fit either", async (t) => {
  const { ask, world } = await startAll(t);
  world.freeForDownloads = 30 * GB;
  assert.match((await ask("/api/add", beyond)).answer.error, /^The drive that qBittorrent downloads to has 30 GB left\. Free up \d+ GB there to fit these episodes\.$/);
  assert.equal(world.list.length, 0);
  world.moods.qbittorrent = "closed"; // can't tell
  assert.equal((await ask("/api/add", beyond)).number, 200);
});

test("you pick two seasons, and another one that's on still misses episodes: nobody asked for that one, so it stays out of it", async (t) => {
  const { ask, world } = await startAll(t);
  assert.equal((await ask("/api/add", { ...beyond, seasons: [1, 2] })).number, 200);
  assert.deepEqual(world.jobs, ["SeriesSearch"]);
  Object.assign(world, { jobs: [], list: [] });
  put(world, show(world, "One Step Beyond"), { wanted: true, seasons: [1] });
  assert.equal((await ask("/api/add", { ...beyond, seasons: [2, 3] })).number, 200);
  assert.deepEqual(world.jobs, [2, 3]);
});

test("a season that won't fit is refused, and the show is off the list again", async (t) => {
  const { ask, world } = await startAll(t);
  world.freeSpace = 37 * GB;
  const { answer } = await ask("/api/add", beyond);
  assert.match(answer.error, /^Your C: drive has 37 GB left\. Free up 21 GB to fit these episodes and keep 20 GB free\.$/);
  assert.equal(world.list.length, 0);
});

test("another season of a show you have: only the drive it lives on counts", async (t) => {
  const { ask, world } = await startAll(t);
  world.setup.sonarr.folders = ["C:\\tv", "D:\\tv"];
  put(world, show(world, "One Step Beyond"), { wanted: true, seasons: [1], folder: "D:\\tv" });
  world.freeIn = { "C:\\tv": 25 * GB, "D:\\tv": 2000 * GB };
  assert.equal((await ask("/api/add", beyond)).number, 200);
  world.freeIn = { "C:\\tv": 2000 * GB, "D:\\tv": 25 * GB };
  assert.match((await ask("/api/add", { ...beyond, seasons: [3] })).answer.error, /^Your D: drive .* 25 GB left/);
  assert.equal(world.list.length, 1, "it stays on the list");
});

test("two folders whose names start the same: it looks at the room in the right one", async (t) => {
  const { ask, world } = await startAll(t);
  world.setup.sonarr.folders = ["\\\\NAS\\tv", "\\\\NAS\\tv2"];
  put(world, show(world, "One Step Beyond"), { wanted: true, seasons: [1], folder: "\\\\NAS\\tv2" });
  world.freeIn = { "\\\\NAS\\tv": 25 * GB, "\\\\NAS\\tv2": 2000 * GB };
  assert.equal((await ask("/api/add", beyond)).answer.error, undefined);
});
