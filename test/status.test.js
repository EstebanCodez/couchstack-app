import test from "node:test";
import assert from "node:assert/strict";
import { startAll, startFakes } from "../fakes/all.js";
import { makeWorld, movie, minutesAgo, put, show } from "../fakes/world.js";

const GB = 1024 ** 3;

const nosferatu = (world, extra) => put(world, movie(world, "Nosferatu"), { wanted: true, ...extra });
const lights = (answer) => Object.fromEntries(answer.lights.map((light) => [light.name, light.state]));

test("everything fine: six green lights and nothing to complain about", async (t) => {
  const { ask } = await startAll(t);
  const { answer } = await ask("/api/status");
  assert.deepEqual(lights(answer), {
    Radarr: "on", Sonarr: "on", Prowlarr: "on", qBittorrent: "on", Jellyfin: "on", "VPN on": "on",
  });
  assert.deepEqual(answer.notes, []);
});

test("one movie, from asked to ready", async (t) => {
  const { ask, world } = await startAll(t);
  const item = nosferatu(world, {});
  const words = async () => (await ask("/api/status")).answer.asked[0].words;

  world.justStarted = minutesAgo(0.3);
  assert.match(await words(), /^Looking for/);
  item.looked = minutesAgo(20);
  // Radarr doesn't know its downloads yet. "Find and download" could bring in a second copy, so there's no button either.
  Object.assign(item, { stage: "downloading", percent: 40 });
  assert.equal(await words(), "Radarr started a moment ago. Give it a minute.");
  assert.equal((await ask("/api/status")).answer.asked[0].state, "waiting");
  world.justStarted = undefined;
  item.stage = undefined;
  assert.equal(await words(), "No good download found.");
  Object.assign(item, { stage: "downloading", percent: 40 });
  assert.equal(await words(), "Downloading, 40%. About 6 minutes left.");
  Object.assign(item, { stage: "moving", percent: 100 });
  assert.equal(await words(), "Moving to your library.");
  item.stage = "here";
  assert.equal(await words(), "Ready.");
});

test("you pressed Force Start in qBittorrent, and nobody sends anything: then it isn't downloading", async (t) => {
  const { ask, world } = await startAll(t);
  const item = nosferatu(world, { stage: "downloading", percent: 40, forced: true });
  const words = async () => (await ask("/api/status")).answer.asked[0].words;
  assert.equal(await words(), "Downloading, 40%. About 6 minutes left.");
  item.dead = true; // the real one goes on calling it forcedDL
  assert.match(await words(), /^Nothing has downloaded for 3 days/);
});

test("ready means a link to its page in Jellyfin", async (t) => {
  const { ask, home, world } = await startAll(t);
  nosferatu(world, { stage: "here" });
  const { answer } = await ask("/api/status");
  assert.match(answer.asked[0].link, /^http:\/\/127\.0\.0\.1:\d+\/web\/#\/details\?id=page-of-653$/);
  // A phone calls this PC by another name. Then the link has that name too, or it goes nowhere.
  const other = await (await fetch(`${home.replace("127.0.0.1", "localhost")}/api/status`)).json();
  assert.match(other.asked[0].link, /^http:\/\/localhost:/);
});

test("Jellyfin hasn't noticed it: say so, and offer to tell it", async (t) => {
  const { ask, world } = await startAll(t);
  nosferatu(world, { stage: "here", unseen: true });
  const [item] = (await ask("/api/status")).answer.asked;
  assert.equal(item.words, "It's here, but Jellyfin hasn't found it yet.");
  assert.equal(item.state, "unseen");
  await ask("/api/notice", {});
  assert.equal((await ask("/api/status")).answer.asked[0].state, "ready");
});

test("Jellyfin has it, and doesn't know its number: the name of the folder is enough", async (t) => {
  const { ask, world } = await startAll(t);
  nosferatu(world, { stage: "here", noNumber: true });
  put(world, show(world, "Pioneer One"), { wanted: true, seasons: [1], stage: "here", noNumber: true });
  const { answer } = await ask("/api/status");
  assert.deepEqual(answer.asked.map((item) => item.words), ["Ready.", "Ready."]);
  for (const item of answer.asked) assert.match(item.link, new RegExp(`page-of-${item.number}$`));
});

test("a movie that's in a collection in Jellyfin is still ready, with a link to its own page", async (t) => {
  const { ask, world } = await startAll(t);
  nosferatu(world, { stage: "here", inCollection: true });
  const [item] = (await ask("/api/status")).answer.asked;
  assert.equal(item.words, "Ready.");
  assert.match(item.link, /page-of-653$/);
});

test("it came in hours ago, and Jellyfin doesn't show it: maybe you deleted it", async (t) => {
  const { ask, world } = await startAll(t);
  nosferatu(world, { stage: "here", unseen: true, came: minutesAgo(180) });
  const [item] = (await ask("/api/status")).answer.asked;
  assert.match(item.words, /^Downloaded, but Jellyfin doesn't show it\. .* If you deleted it yourself, delete it in Radarr too/);
  assert.equal(item.state, "unseen");
});

test("Jellyfin got a new key: it's ready, there's no link, and a note says why", async (t) => {
  const { ask, world } = await startAll(t);
  nosferatu(world, { stage: "here" });
  world.moods.jellyfin = "newkey";
  const { answer } = await ask("/api/status");
  assert.equal(answer.asked[0].words, "Ready.");
  assert.equal(answer.asked[0].link, undefined);
  assert.match(answer.notes[0].words, /Jellyfin doesn't accept the saved key/);
});

test("a show says which seasons, and how far they are", async (t) => {
  const { ask, world } = await startAll(t);
  put(world, show(world, "Pioneer One"), { wanted: true, seasons: [1], stage: "downloading", percent: 50 });
  const { answer } = await ask("/api/status");
  assert.equal(answer.asked[0].title, "Pioneer One, season 1");
  assert.equal(answer.asked[0].percent, 50);

  const beyond = show(world, "One Step Beyond");
  beyond.episodes = Array(30).fill(22);
  const mine = put(world, beyond, { wanted: true, seasons: beyond.episodes.map((_, i) => i + 1) });
  const title = async () => (await ask("/api/status")).answer.asked.find((one) => one.title.startsWith("One")).title;
  assert.equal(await title(), "One Step Beyond, seasons 1 to 30");
  mine.seasons = [1, 2, 30]; // not in a row
  assert.equal(await title(), "One Step Beyond, seasons 1, 2, and 30");
  mine.seasons = [1, 2];
  assert.equal(await title(), "One Step Beyond, seasons 1 and 2");
});

test("the bar needs to know how many episodes still have to come, and not only the ones in qBittorrent", async (t) => {
  const { ask, world } = await startAll(t);
  const mine = put(world, show(world, "Pioneer One"), { wanted: true, seasons: [1], have: 2, looked: minutesAgo(3) });
  const read = async () => (await ask("/api/status")).answer.asked[0].episodes;
  Object.assign(mine, { other: { stage: "downloading", percent: 50, picked: [1], found: minutesAgo(2) } }); // one loose episode
  assert.deepEqual(await read(), { done: 0, coming: 1, missing: 1 }); // it's done searching, so nobody waits for the others
  Object.assign(mine, { searching: true, began: minutesAgo(0) });
  assert.deepEqual(await read(), { done: 0, coming: 1, missing: 4 });
  assert.match((await ask("/api/status")).answer.asked[0].left, /still looking for more/); // so nobody knows how long it takes
  mine.have = 3; // one of them is in. Your phone asks this too, and it gets the same number
  assert.deepEqual(await read(), { done: 1, coming: 1, missing: 3 });
  Object.assign(mine, { searching: false, other: undefined });
  await read(); // now nothing comes in anymore, so the next download starts at 0
  Object.assign(mine, { other: { stage: "downloading", percent: 50, picked: [1], found: minutesAgo(0) } });
  assert.deepEqual(await read(), { done: 0, coming: 1, missing: 1 });
});

test("a show that's half here, one that isn't out yet, and one nobody is looking for", async (t) => {
  const { ask, world } = await startAll(t);
  const pioneer = put(world, show(world, "Pioneer One"), { wanted: true, seasons: [1], stage: "downloading", percent: 50, have: 2 });
  const words = async () => (await ask("/api/status")).answer.asked[0].words;
  assert.match(await words(), /^2 of 6 episodes are here\. Downloading, 50%/);
  Object.assign(pioneer, { wanted: false, stage: "looking", have: 0, seasons: [] });
  assert.equal(await words(), "On the list, but Sonarr isn't looking for it.");
  assert.equal((await ask("/api/status")).answer.asked[0].title, "Pioneer One");

  show(world, "One Step Beyond").episodes.push(0); // a season without any episodes yet
  world.list = [];
  put(world, show(world, "One Step Beyond"), { wanted: true, seasons: [4] });
  assert.match(await words(), /^Not out yet\. (The search starts when it is|Once it is, Sonarr downloads the first good copy)\.$/);
});

test("you have season 1, and pick season 2 that isn't out yet: it's on the list again, and says so", async (t) => {
  const { ask, world } = await startAll(t);
  show(world, "Pioneer One").episodes.push(0);
  put(world, show(world, "Pioneer One"), { wanted: true, seasons: [1], stage: "here", asked: minutesAgo(aMonth) });
  put(world, movie(world, "Metropolis"), { wanted: true, asked: minutesAgo(5) });
  assert.equal((await ask("/api/status")).answer.asked.length, 1);

  await ask("/api/add", { kind: "show", number: 170551, seasons: [2] });
  const item = (await ask("/api/status")).answer.asked.find(({ kind }) => kind === "show");
  assert.equal(item.title, "Pioneer One, seasons 1 and 2");
  assert.equal(item.words, "Everything that's out is here. New episodes download automatically.");
  assert.equal(item.state, "ready");
});

test("a season you switched off again doesn't count, even when its files are still here", async (t) => {
  const { ask, world } = await startAll(t);
  put(world, show(world, "One Step Beyond"), { wanted: true, seasons: [2], kept: [1], looked: minutesAgo(20) });
  const words = async () => (await ask("/api/status")).answer.asked[0].words;
  assert.equal(await words(), "No good download found.");
  world.list[0].have = 5;
  assert.match(await words(), /^5 of 37 episodes are here\. /);
});

test("you watched an old show and threw it away: nobody is looking for it, and it isn't 'not out yet'", async (t) => {
  const { ask, world } = await startAll(t);
  put(world, show(world, "One Step Beyond"), { wanted: true, seasons: [1], thrownAway: [1] });
  assert.equal((await ask("/api/status")).answer.asked[0].words, "On the list, but Sonarr isn't looking for it.");

  // The same numbers, for another reason: Sonarr has no dates for these episodes. It does look for those.
  Object.assign(world.list[0], { thrownAway: [], undated: [1], looked: minutesAgo(20) });
  const read = async () => (await ask("/api/status")).answer.asked[0];
  assert.equal((await read()).words, "No good download found.");
  assert.equal((await read()).looked, "Last searched 20 minutes ago");

  // It counts one as soon as it's here. So with 1 of the 22, its numbers look like you have them all.
  world.list[0].have = 1;
  assert.match((await read()).words, /^1 of 22 episodes are here\. /);
  Object.assign(world.list[0], { seasons: [1, 2], undated: [2], have: 22 }); // all of season 1, and nothing of season 2
  assert.match((await read()).words, /^22 of 59 episodes are here\. /);
  world.list[0].stage = "here";
  assert.equal((await read()).words, "Ready.");

  // Only one or two of the 22 have a date, and one is here. The rest counts too.
  for (const dated of [1, 2]) {
    Object.assign(world.list[0], { seasons: [1], undated: undefined, dated, have: 1, stage: "looking" });
    assert.match((await read()).words, /^1 of 22 episodes are here\. /, `${dated} with a date`);
  }
});

test("no season switched on: then the whole show counts", async (t) => {
  const { ask, world } = await startAll(t);
  const pioneer = put(world, show(world, "Pioneer One"), { wanted: true, seasons: [], kept: [1], stage: "here", asked: minutesAgo(5) });
  const words = async () => (await ask("/api/status")).answer.asked[0].words;
  assert.equal(await words(), "Ready.");
  Object.assign(pioneer, { kept: [], loose: 3, stage: "looking", looked: minutesAgo(20) }); // only three episodes are switched on
  assert.equal(await words(), "No good download found.");
});

test("it only says that the rest comes by itself when there is a rest", async (t) => {
  const { ask, world } = await startAll(t);
  const pioneer = put(world, show(world, "Pioneer One"), { wanted: true, seasons: [1], stage: "here", asked: minutesAgo(5), fewer: 2 });
  const words = async () => (await ask("/api/status")).answer.asked[0].words;
  assert.equal(await words(), "Ready."); // you switched two old ones off
  pioneer.next = minutesAgo(-3 * 1440); // the next one comes in three days
  assert.equal(await words(), "Everything that's out is here. New episodes download automatically.");
  pioneer.wanted = false; // you switched the whole show off in Sonarr, so it doesn't
  assert.equal(await words(), "Ready.");
});

test("an episode came in five minutes ago, and one last week: the newest one counts", async (t) => {
  const { ask, world } = await startAll(t);
  nosferatu(world, { stage: "here", asked: minutesAgo(aMonth), came: minutesAgo(2 * 1440) });
  put(world, show(world, "Pioneer One"), { wanted: true, seasons: [1], stage: "here", asked: minutesAgo(aMonth), came: [minutesAgo(7 * 1440), minutesAgo(5)] });
  assert.deepEqual((await ask("/api/status")).answer.asked.map((one) => one.title), ["Pioneer One, season 1", "Nosferatu"]);
});

test("what happened last is at the top, and that can be: it came in", async (t) => {
  const { ask, world } = await startAll(t);
  const old = nosferatu(world, { asked: minutesAgo(aMonth) });
  put(world, movie(world, "Metropolis"), { wanted: true, asked: minutesAgo(5) });
  const first = async () => (await ask("/api/status")).answer.asked[0].title;
  assert.equal(await first(), "Metropolis");
  Object.assign(old, { stage: "downloading", percent: 40, found: minutesAgo(3) }); // it kept looking, and found one
  assert.equal(await first(), "Nosferatu");
  world.list[1].looked = minutesAgo(2);
  assert.equal(await first(), "Metropolis");
  Object.assign(old, { stage: "here", came: minutesAgo(1) });
  assert.equal(await first(), "Metropolis"); // what you have makes room for what's coming in
});

test("what you asked for last is at the top", async (t) => {
  const { ask, world } = await startAll(t);
  nosferatu(world, { asked: minutesAgo(30) });
  put(world, movie(world, "Metropolis"), { wanted: true, asked: minutesAgo(5) });
  put(world, show(world, "Pioneer One"), { wanted: true, seasons: [1], asked: minutesAgo(60) });
  const titles = async () => (await ask("/api/status")).answer.asked.map((one) => one.title);
  assert.deepEqual(await titles(), ["Metropolis", "Nosferatu", "Pioneer One, season 1"]);
  await ask("/api/look", { kind: "show", number: 170551 });
  assert.deepEqual(await titles(), ["Pioneer One, season 1", "Metropolis", "Nosferatu"]);
  await ask("/api/look", { kind: "movie", number: 653 });
  assert.deepEqual(await titles(), ["Nosferatu", "Pioneer One, season 1", "Metropolis"]);

  // The old movie and its remake: then the year says which is which.
  put(world, { ...movie(world, "Nosferatu"), number: 426063, year: 2024 }, { wanted: true, asked: minutesAgo(0) });
  assert.deepEqual((await titles()).filter((one) => one.startsWith("Nosferatu")).sort(), ["Nosferatu (1922)", "Nosferatu (2024)"]);

  for (let i = 0; i < 20; i++) nosferatu(world);
  const { asked, more } = (await ask("/api/status")).answer;
  assert.deepEqual([asked.length, more], [20, world.list.length - 20]); // the page says how many more there are
});

test("what's coming in goes first, and only that counts for the ones that don't fit", async (t) => {
  const { ask, world } = await startAll(t);
  for (let i = 0; i < 25; i++) nosferatu(world, { stage: "here", came: minutesAgo(i), asked: minutesAgo(100) });
  put(world, movie(world, "Metropolis"), { wanted: true, asked: minutesAgo(500) });
  const look = async () => (await ask("/api/status")).answer;
  const { asked, more } = await look();
  assert.deepEqual([asked[0].title, asked.length, more], ["Metropolis", 21, 0]); // the rest is in your Library
  for (let i = 0; i < 21; i++) nosferatu(world, { asked: minutesAgo(50) });
  assert.equal((await look()).more, 2);
});

test("VPN off: the light, the note and the movie all say so", async (t) => {
  const { ask, world } = await startAll(t);
  nosferatu(world, { stage: "downloading", percent: 40 });
  world.vpn = false;
  const { answer } = await ask("/api/status");
  assert.equal(lights(answer)["VPN off"], "off");
  assert.equal(answer.notes[0].title, "Downloads are paused");
  assert.equal(answer.asked[0].words, "Paused at 40%. Waiting for your VPN.");
});

test("the VPN is off, but it left its card behind: then it has no real address", async (t) => {
  const { ask, world } = await startAll(t);
  world.vpnAddresses = ["fe80::7", "169.254.7.7"];
  const { answer } = await ask("/api/status");
  assert.equal(lights(answer)["VPN off"], "off");
  assert.equal(answer.notes[0].title, "Downloads are paused");
});

test("tied to Wi-Fi: that's not a VPN, so the light isn't green", async (t) => {
  const { ask, world } = await startAll(t);
  world.network.current_network_interface = "wireless_32768";
  const { answer } = await ask("/api/status");
  assert.equal(lights(answer)["VPN not set"], "off");
  assert.match(answer.notes[0].title, /uses Wi-Fi/);
});

test("qBittorrent closed: the VPN light is never green on a guess", async (t) => {
  const { ask, world } = await startAll(t);
  world.moods.qbittorrent = "closed";
  nosferatu(world, {});
  const { answer } = await ask("/api/status");
  assert.equal(lights(answer)["VPN, can't tell"], "unknown");
  assert.equal(lights(answer).qBittorrent, "off");
  assert.deepEqual(answer.notes.map((note) => note.title), ["qBittorrent doesn't answer"], "once is enough");
  assert.match(answer.notes[0].words, /^Until it does, nothing downloads\. Open it on your PC and/); // it has a window
  assert.match(answer.asked[0].words, /can't reach qBittorrent|^Waiting for qBittorrent/);
});

test("Radarr closed: red light, what to do, and your shows are still there", async (t) => {
  const { ask, world } = await startAll(t);
  put(world, show(world, "Pioneer One"), { wanted: true, seasons: [1] });
  world.moods.radarr = "closed";
  const { answer } = await ask("/api/status");
  assert.equal(lights(answer).Radarr, "off");
  assert.equal(answer.notes[0].title, "Radarr doesn't answer");
  assert.match(answer.notes[0].words, /^Until it does, you can't add movies\. .* restart your PC/); // and this one hasn't
  assert.equal(answer.asked.length, 1);
});

test("open, but with a new key: green lights, and notes that say so", async (t) => {
  const { ask } = await startAll(t, { key: "an-old-key" });
  const { answer } = await ask("/api/status");
  assert.equal(lights(answer).Radarr, "on");
  assert.equal(lights(answer)["VPN, can't tell"], "unknown");
  assert.deepEqual(answer.notes.map((note) => note.title), [
    "Can't check your VPN in qBittorrent",
    "Can't load your downloads from Radarr",
    "Can't load your downloads from Sonarr",
  ]);
  for (const note of answer.notes) assert.match(note.words, /doesn't accept the saved key/);
});

const aMonth = 60 * 24 * 30;

test("what came in long ago is off the list", async (t) => {
  const { ask, world } = await startAll(t);
  nosferatu(world, { stage: "here", asked: minutesAgo(aMonth) });
  put(world, show(world, "Pioneer One"), { wanted: true, seasons: [1], stage: "here", asked: minutesAgo(aMonth) });
  assert.equal((await ask("/api/status")).answer.asked.length, 0);
});

test("asked for long ago, and it came in only now: that's on the list", async (t) => {
  const { ask, world } = await startAll(t);
  const now = { stage: "here", asked: minutesAgo(aMonth), came: minutesAgo(5) };
  nosferatu(world, now);
  put(world, show(world, "Pioneer One"), { wanted: true, seasons: [1], ...now });
  assert.deepEqual((await ask("/api/status")).answer.asked.map((item) => item.words), ["Ready.", "Ready."]);
});

test("a show you added a second ago has no numbers yet. The others are still there", async (t) => {
  const { ask, world } = await startAll(t);
  put(world, show(world, "Pioneer One"), { wanted: true, seasons: [1], isBrandNew: true });
  put(world, show(world, "One Step Beyond"), { wanted: true, seasons: [1] });
  const { answer } = await ask("/api/status");
  assert.equal(answer.asked.length, 2);
  assert.deepEqual(answer.notes, []);
});

test("Find and download asks for a new search, and switches a forgotten movie on", async (t) => {
  const { ask, world } = await startAll(t);
  const item = nosferatu(world, { wanted: false, looked: minutesAgo(500) });
  assert.match((await ask("/api/status")).answer.asked[0].words, /isn't looking for it/);
  await ask("/api/look", { kind: "movie", number: 653 });
  assert.equal(item.wanted, true);
  assert.match((await ask("/api/status")).answer.asked[0].words, /^Looking for/);

  // It's switched on in Radarr, but it's old and has no date. Then Radarr never looks, so it needs the button too.
  Object.assign(item, { undated: true, from: "released", looked: minutesAgo(500) });
  assert.match((await ask("/api/status")).answer.asked[0].words, /isn't looking for it/);
  await ask("/api/look", { kind: "movie", number: 653 });
  assert.match((await ask("/api/status")).answer.asked[0].words, /^Looking for/);
});

test("Find and download works for a show too, and it says when it looked last", async (t) => {
  const { ask, world } = await startAll(t);
  put(world, show(world, "One Step Beyond"), { wanted: true, seasons: [1], looked: minutesAgo(1) });
  put(world, show(world, "Pioneer One"), { wanted: true, seasons: [1], looked: minutesAgo(180) });
  const pioneer = async () => (await ask("/api/status")).answer.asked.find((one) => one.number === 170551);
  assert.equal((await pioneer()).looked, "Last searched 3 hours ago");
  await ask("/api/look", { kind: "show", number: 170551 });
  assert.match((await pioneer()).words, /^Looking for/);
  assert.equal((await ask("/api/look", { kind: "show", number: 1 })).answer.error, "That show isn't on your list.");
  assert.equal((await ask("/api/look", { kind: "movie", number: 1 })).answer.error, "That movie isn't on your list.");
});

test("Find and download can bring in a whole movie, so it needs room for that too", async (t) => {
  const { ask, world } = await startAll(t);
  const movie = nosferatu(world, { wanted: false, looked: minutesAgo(20) });
  const beyond = put(world, show(world, "One Step Beyond"), { wanted: true, seasons: [2], have: 35, looked: minutesAgo(20) });
  const look = async (kind, number) => (await ask("/api/look", { kind, number })).answer.error;
  world.freeSpace = 1 * GB;
  assert.match(await look("movie", 653), /nearly full: 1 GB left\. Free up 23 GB to fit this movie/);
  assert.match(await look("show", 76479), /nearly full: 1 GB left\. Free up 22 GB to fit these episodes/); // it has 35 of the 37, so only two have to come
  Object.assign(beyond, { have: 0, undated: [2] }); // Sonarr doesn't count these, and it does look for them
  assert.match(await look("show", 76479), /Free up \d+ GB to fit these episodes/);
  movie.minutes = 0; // nobody knows how long it is
  assert.match(await look("movie", 653), /Free up 24 GB to fit this movie/);
  assert.deepEqual([movie.times, beyond.times, movie.wanted], [undefined, undefined, false], "nobody started looking");
  put(world, show(world, "Pioneer One"), { wanted: true, seasons: [1], have: 6 }); // all of it is here
  assert.equal(await look("show", 170551), undefined);

  world.freeSpace = 500 * GB;
  assert.equal(await look("movie", 653), undefined);
  assert.equal(await look("show", 76479), undefined);
  assert.deepEqual([movie.times, beyond.times], [1, 1]);
});

test("a slow app doesn't break when you stop waiting for it", async (t) => {
  const { world } = await startAll(t);
  const ping = (patience) => fetch(`${world.addresses.prowlarr}/ping`, { signal: AbortSignal.timeout(patience) });
  world.moods.prowlarr = "slow";
  await assert.rejects(ping(50));
  world.moods.prowlarr = "ok";
  assert.equal((await ping(2000)).status, 200);
});

test("twenty others wait for something: what moves is still on the page, and so is what came in just now", async (t) => {
  const { ask, world } = await startAll(t);
  for (let i = 0; i < 20; i++) put(world, { number: 5000 + i, title: `Wish ${i}`, year: 2030, minutes: 90, poster: null }, { wanted: true, undated: true, asked: minutesAgo(60) });
  const item = nosferatu(world, { stage: "downloading", percent: 60, asked: minutesAgo(1500) });
  const look = async () => {
    const { asked, more } = (await ask("/api/status")).answer;
    return [asked.find(({ title }) => title === "Nosferatu")?.state, more];
  };
  assert.deepEqual(await look(), ["downloading", 1]);
  Object.assign(item, { stage: "here", came: minutesAgo(0) });
  assert.deepEqual(await look(), ["ready", 0]);
  item.came = minutesAgo(30);
  assert.deepEqual(await look(), ["ready", 0]); // what came in has twenty places of its own
});

test("another copy comes in, and Jellyfin doesn't know the movie: it still says how far that copy is", async (t) => {
  const { ask, world } = await startAll(t);
  const item = nosferatu(world, { stage: "here", came: minutesAgo(5), unseen: true });
  item.other = { stage: "downloading", percent: 40, release: "Nosferatu.1922.GOOD", size: 5 * GB, id: "F".repeat(40) };
  const [row] = (await ask("/api/status")).answer.asked;
  assert.match(row.words, /Other copy: Downloading, 40%/);
});

const readStatus = async (...asked) => (await import("../server/status.js")).readStatus(...asked);
const timed = async (work) => {
  const start = performance.now();
  return { ...(await work()), took: performance.now() - start };
};

test("Jellyfin needs long for its list: your page doesn't wait for that, and keeps the links it had", async (t) => {
  const { ask, world } = await startAll(t);
  nosferatu(world, { stage: "here" });
  const [before] = (await ask("/api/status")).answer.asked;
  assert.match(before.link, /page-of-653/);
  world.hangs = "GET /Items";
  const { answer, took } = await timed(() => ask("/api/status"));
  assert.ok(took < 6000, `it took ${took} ms, and your phone gives up after 15 seconds`);
  assert.deepEqual([answer.asked[0], answer.notes], [before, []]);
});

test("a folder on a PC that's off: your page doesn't wait for that, and what it knew stays", async () => {
  const { watchFolders } = await import("../server/folderwatch.js");
  const world = makeWorld();
  const { servers, apps } = await startFakes(world, { anyPort: true });
  const radarr = { ...apps.find((app) => app.type === "radarr"), key: "pretend-key" };
  const real = Date.now;
  let later = 0;
  Date.now = () => real() + later;
  try {
    const look = watchFolders();
    world.setup.radarr.folders = [world.gone];
    await look([radarr]);
    const [note] = await look([radarr]); // it looks twice, before it says that
    assert.match(note.title, /^Radarr can't/);
    for (const [how, most] of [[{ trips: "GET /api/v3/rootfolder" }, 1000], [{ hangs: "GET /api/v3/rootfolder" }, 4500]]) {
      later += 61_000;
      Object.assign(world, { trips: undefined }, how);
      const { took, ...answer } = await timed(async () => ({ notes: await look([radarr]) }));
      assert.deepEqual(answer.notes, [note]);
      assert.ok(took < most, `it took ${took} ms`);
    }
  } finally {
    Date.now = real;
    servers.forEach((server) => (server.close(), server.closeAllConnections()));
  }
});

test("you connect Jellyfin again: what the old one said doesn't count anymore. And a list from before can't tell what's missing", async (t) => {
  const { world } = await startAll(t);
  const app = (type, name) => ({ type, name, address: world.addresses[type], key: "pretend-key" });
  const stack = { list: [], radarr: app("radarr", "Radarr"), jellyfin: app("jellyfin", "Jellyfin"), folderNotes: async () => [], lookAtPick: (item) => item };
  stack.list = [stack.radarr, stack.jellyfin];
  const item = nosferatu(world, { stage: "here", came: minutesAgo(5) });
  const look = () => readStatus(stack, "localhost:3000");
  world.moods.jellyfin = "newkey";
  assert.match((await look()).notes[0].words, /^Jellyfin doesn't accept/);
  delete world.moods.jellyfin;
  stack.jellyfin = { ...stack.jellyfin };
  const [found] = (await look()).asked;
  assert.match(found.link, /page-of-653/);

  // The list is from last night, and this one came in after that.
  stack.pages["localhost:3000"].pages = new Map();
  stack.pages["localhost:3000"].since = Date.now() - 5 * 60 * 60_000;
  item.came = minutesAgo(120);
  world.hangs = "GET /Items";
  const [now] = (await look()).asked;
  assert.deepEqual([now.state, now.words], ["ready", "Ready."]);
});

test("a VPN box without a qBittorrent: you still see the other lights", async (t) => {
  const { world } = await startAll(t);
  const radarr = { type: "radarr", name: "Radarr", address: world.addresses.radarr, key: "pretend-key" };
  const { lights } = await readStatus({ list: [radarr], radarr, box: {}, folderNotes: async () => [], lookAtPick: (item) => item }, "localhost:3000");
  assert.deepEqual(lights, [{ name: "Radarr", state: "on" }]);
});

test("your VPN was off for an hour: that hour doesn't count, so nobody says yet that nobody is sharing it", async (t) => {
  const real = Date.now;
  let later = 0;
  Date.now = () => real() + later;
  t.after(() => (Date.now = real));
  const { ask, world } = await startAll(t);
  nosferatu(world, { stage: "downloading", percent: 40 });
  const look = async (minutes) => {
    later += minutes * 60_000;
    return (await ask("/api/status")).answer.asked[0].words;
  };
  world.vpn = false;
  assert.match(await look(0), /^Paused at 40%/);
  assert.match(await look(60), /^Paused at 40%/);
  Object.assign(world, { vpn: true, isDeaf: "alone" }); // it's back, and nothing comes in yet
  assert.match(await look(0), /^Downloading, 40%/);
  assert.match(await look(3), /^Nobody is sharing/);
});

test("your VPN is on a server that can block downloads: nobody says that nobody is sharing it", async (t) => {
  const { ask, world } = await startAll(t);
  nosferatu(world, { stage: "downloading", percent: 40, dead: true, downloadId: "BLOCKED" });
  const look = async () => (await ask("/api/status")).answer.asked[0];
  assert.match((await look()).words, /^Nothing has downloaded for 3 days/);
  Object.assign(world.proton, { p2p: false, port: null });
  const { words, state, percent } = await look();
  assert.deepEqual([words, state, percent], ["Your VPN server can block this. On your PC, switch to a P2P server first.", "stuck", 40]);
});
