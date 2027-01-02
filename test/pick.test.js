// Pick another copy: getting one, and what happens to the one before it.
import assert from "node:assert/strict";
import test from "node:test";
import { startAll } from "../fakes/all.js";
import { episodeId } from "../fakes/copies.js";
import { movie, minutesAgo, put, show } from "../fakes/world.js";

const nosferatu = { kind: "movie", number: 653 };
const pioneer = { kind: "show", number: 170551 };

const goesOn = /^Download started\. The other copy keeps downloading too(, and may replace this one when it's done)?\.$/;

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
  return { ...all, mine, look, pick, row };
}
const addShow = (world, extra) => put(world, show(world, "Pioneer One"), { wanted: true, seasons: [1], ...extra });

test("pick one while another is coming in: the new one comes, and the old one goes", async (t) => {
  const { world, pick, row, look, mine } = await begin(t, { stage: "downloading", percent: 40 });
  const { answer } = await pick("GOOD");
  assert.deepEqual(answer, { coming: [], words: "Download started." });
  assert.deepEqual(world.stoppedOne, { id: mine.id * 10, isGone: true, isBlocked: true, isQuiet: true }, "gone from qBittorrent, and nothing looks for another one");
  assert.match((await row()).words, /^Downloading, 0%\./);
  const { copies } = (await look()).answer;
  assert.equal(copies.find((one) => one.now === "coming").name, "Nosferatu.1922.1080p.BluRay.x264-GOOD");
  assert.match((await pick("GOOD")).answer.error, /already downloading/);
});

test("one that's stuck goes too. One that's going into your library right now doesn't", async (t) => {
  const { world, pick, mine } = await begin(t, { stage: "moving", state: "importBlocked", said: "Sample" });
  assert.equal((await pick("GOOD")).answer.words, "Download started.");
  Object.assign(mine, { stage: "moving", state: "importing", said: undefined, other: undefined });
  delete world.stoppedOne;
  const { answer } = await pick("H265-SMALL");
  assert.deepEqual(answer, { coming: ["Nosferatu.first"], words: "Download started." });
  assert.equal(world.stoppedOne, undefined);
});

test("nobody shares the one that you pick: then the other one keeps coming in", async (t) => {
  const { world, pick } = await begin(t, { stage: "downloading", percent: 40 });
  const { answer } = await pick("DEAD");
  assert.equal(answer.words, "Download started. The other copy keeps downloading too, and may replace this one when it's done.");
  assert.equal(answer.coming.length, 1);
  assert.equal(world.stoppedOne, undefined);
});

test("a download that two movies share stays", async (t) => {
  const { world, pick } = await begin(t, { stage: "downloading", downloadId: "BOTH" });
  put(world, movie(world, "Metropolis"), { wanted: true, stage: "downloading", downloadId: "BOTH" });
  assert.match((await pick("GOOD")).answer.words, goesOn);
  assert.equal(world.stoppedOne, undefined);
});

test("the site says no: the old download stays, and you hear it", async (t) => {
  const { world, pick, row } = await begin(t, { stage: "downloading", percent: 40 });
  world.siteGone = true;
  assert.match((await pick("GOOD")).answer.error, /^Can't download that copy\./);
  assert.equal(world.stoppedOne, undefined);
  assert.match((await row()).words, /^Downloading, 40%/);
});

test("a list that's too old, or that isn't yours, gets you nothing", async (t) => {
  const { world, look, ask } = await begin(t);
  const { answer } = await look();
  const send = { ...nosferatu, season: null, list: answer.list, id: 1 };
  const tooOld = /^This list is out of date/;
  assert.match((await ask("/api/pick", { ...send, list: answer.list - 1 })).answer.error, tooOld);
  for (const id of [99, -1, "x", undefined, 6]) assert.match((await ask("/api/pick", { ...send, id })).answer.error, tooOld, "6 is the disc");
  world.found.clear(); // Radarr restarted
  assert.match((await ask("/api/pick", send)).answer.error, tooOld);
});

test("a copy that doesn't fit on your drive doesn't start", async (t) => {
  const { world, pick, mine } = await begin(t);
  world.freeSpace = 60 * 1024 ** 3;
  assert.match((await pick("REMUX")).answer.error, /has 60 GB left\. Free up 21 GB to fit this movie and keep 20 GB free/);
  assert.equal(mine.other, undefined);
  assert.equal((await pick("GOOD")).answer.words, "Download started.");
});

test("you have it already: you can keep watching, and you see how far the other one is", async (t) => {
  const { pick, row, look, mine } = await begin(t, { stage: "here", asked: minutesAgo(90_000), release: "Nosferatu.1922.1080p.WEB-DL.H265-SMALL" });
  assert.equal(await row(), undefined, "from long ago, so it's not on the Search page");
  assert.equal((await look()).answer.copies.find((one) => one.now).name, "Nosferatu.1922.1080p.WEB-DL.H265-SMALL");
  await pick("GOOD");
  mine.other.percent = 30;
  const now = await row();
  assert.equal(now.state, "ready");
  assert.equal(now.percent, 30);
  assert.match(now.words, /^Ready\. Other copy: Downloading, 30%\./);
  assert.match(now.link, /page-of-653/);
});

test("Radarr needs a moment before it shows the new one. Until then the row says that it's coming", async (t) => {
  const { pick, row, world, mine } = await begin(t, { looked: minutesAgo(30) });
  await pick("GOOD");
  world.justStarted = true; // then its queue is empty
  assert.match((await row()).words, /^Downloading, 0%\./, "qBittorrent knows it already");
  mine.other.percent = 100;
  assert.equal((await row()).words, "Downloading the copy you picked.");
});

test("one episode doesn't stop the whole season that's coming in. A season does", async (t) => {
  const { world, pick } = await begin(t);
  const mine = addShow(world, { stage: "downloading", percent: 10 });
  assert.match((await pick("ONE", pioneer)).answer.words, goesOn);
  assert.equal(world.stoppedOne, undefined);
  delete mine.other;
  assert.equal((await pick("SMALL", pioneer)).answer.words, "Download started.");
  assert.equal(world.stoppedOne.id, mine.id * 10);
});

test("a download with other episodes has nothing to do with it", async (t) => {
  const { world, pick } = await begin(t);
  const mine = addShow(world, { stage: "downloading" });
  mine.picked = [episodeId(mine, 1, 0)];
  assert.deepEqual((await pick("ONE", pioneer)).answer, { coming: ["Pioneer One.first"], words: "Download started." });
  assert.equal(world.stoppedOne, undefined);
});

test("that one stops too when you pick another", async (t) => {
  const { world, pick } = await begin(t);
  const mine = addShow(world, { stage: "here" });
  world.hadBefore = true;
  await pick("SMALL", pioneer);
  const [first] = [mine.other.downloadId];
  assert.match((await pick("ONE", pioneer)).answer.words, goesOn, "one episode doesn't stop a season");
  assert.deepEqual(world.thrownOut, []);
  Object.assign(mine.other, { downloadId: first, picked: Array.from({ length: 6 }, (_, i) => episodeId(mine, 1, i)) });
  assert.equal((await pick("GOOD", pioneer)).answer.words, "Download started.");
  assert.deepEqual(world.thrownOut, [first.toLowerCase()]);
});

test("one episode doesn't stop a better season, also when it's the only one you miss", async (t) => {
  const { world, pick } = await begin(t);
  addShow(world, { stage: "downloading", percent: 90, have: 5 });
  assert.match((await pick("ONE", pioneer)).answer.words, goesOn);
  assert.equal(world.stoppedOne, undefined);
});

test("a season that's in, apart from one episode: that episode is enough to stop the rest of it", async (t) => {
  const { world, pick } = await begin(t);
  const mine = addShow(world, { stage: "moving", state: "importBlocked", said: "already imported at", have: 5 });
  const id = `PRETEND${mine.id}`;
  const line = (eventType, i, ago) => ({ eventType, downloadId: id, episodeId: episodeId(mine, 1, i), date: minutesAgo(ago) });
  mine.diary = [0, 1, 2, 3, 4, 5].flatMap((i) => [line("grabbed", i, 9), ...(i === 2 ? [] : [line("downloadFolderImported", i, 5)])]);
  assert.equal((await pick("ONE", pioneer)).answer.words, "Download started.");
  assert.equal(world.stoppedOne.id, mine.id * 10);
});

test("qBittorrent gives it another name than the site: it's still the one that's coming in", async (t) => {
  const { look, pick, mine } = await begin(t);
  await pick("GOOD");
  mine.other.torrentName = "nosferatu 1922 good.mkv";
  assert.equal((await look()).answer.copies.find((one) => one.now).name, "Nosferatu.1922.1080p.BluRay.x264-GOOD");
  assert.match((await pick("GOOD")).answer.error, /already downloading/);
});

test("a show that's still on TV shows the other copy too", async (t) => {
  const { ask, world, pick } = await begin(t);
  const mine = addShow(world, { stage: "here", next: "2099-01-01T00:00:00Z" });
  await pick("SMALL", pioneer);
  mine.other.percent = 30;
  assert.match((await ask("/api/status")).answer.asked.find((one) => one.kind === "show").words, /Other copy: Downloading, 30%/);
});

test("the last episode came from another copy: then the next one you pick clears the stuck season", async (t) => {
  const { world, pick } = await begin(t);
  const mine = addShow(world, { stage: "moving", state: "importBlocked", said: "already imported at", have: 5 });
  const line = (eventType, i, ago, downloadId = `PRETEND${mine.id}`) => ({ eventType, downloadId, episodeId: episodeId(mine, 1, i), date: minutesAgo(ago) });
  mine.diary = [0, 1, 2, 3, 4, 5].flatMap((i) => [line("grabbed", i, 9), ...(i === 2 ? [] : [line("downloadFolderImported", i, 5, i === 5 ? "ANOTHER" : undefined)])]);
  await pick("ONE", pioneer);
  assert.equal(world.stoppedOne.id, mine.id * 10);
});

test("the show is complete, and an old download of it is still stuck: it's just ready", async (t) => {
  const { world, ask } = await begin(t);
  const mine = addShow(world, { stage: "here" });
  for (const said of ["One or more episodes expected in this release were not imported or missing", "Episode file already imported at 1/2/2026"]) {
    mine.other = { stage: "moving", state: "importBlocked", said, release: "OLD", downloadId: "OLD", found: minutesAgo(60_000), source: "Rss" };
    assert.equal((await ask("/api/status")).answer.asked.find((one) => one.kind === "show").words, "Ready.");
  }
});

test("a stuck season that Sonarr's diary doesn't know: one episode doesn't stop it", async (t) => {
  const { world, pick } = await begin(t);
  const mine = addShow(world, { stage: "moving", state: "importBlocked", said: "Not an upgrade", have: 6 });
  mine.diary = [0, 1, 2, 3, 4, 5].map((i) => ({ eventType: "downloadFolderImported", downloadId: "LAST-YEAR", episodeId: episodeId(mine, 1, i), date: minutesAgo(500_000) }));
  await pick("ONE", pioneer);
  assert.equal(world.stoppedOne, undefined);
});

test("a season that's all in stays when you pick something from another season", async (t) => {
  const { world, pick } = await begin(t);
  const mine = put(world, show(world, "One Step Beyond"), { wanted: true, seasons: [1, 2], stage: "moving", state: "importBlocked", said: "already imported at" });
  const line = (eventType, i, ago) => ({ eventType, downloadId: `PRETEND${mine.id}`, episodeId: episodeId(mine, 1, i), date: minutesAgo(ago) });
  mine.onlySeason = 1;
  mine.diary = Array.from({ length: mine.episodes[0] }, (_, i) => [line("grabbed", i, 9), line("downloadFolderImported", i, 5)]).flat();
  await pick("ONE", { kind: "show", number: mine.number, season: 2 });
  assert.equal(world.stoppedOne, undefined);
});
