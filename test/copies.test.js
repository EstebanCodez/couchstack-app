// Pick another copy: the list.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { startAll } from "../fakes/all.js";
import { movie, put, show } from "../fakes/world.js";

const nosferatu = { kind: "movie", number: 653 };
const pioneer = { kind: "show", number: 170551 };

async function begin(t, extra, options) {
  const all = await startAll(t, options);
  const { world, ask } = all;
  const mine = put(world, movie(world, "Nosferatu"), { wanted: true, ...extra });
  const look = (more) => ask("/api/copies", { ...nosferatu, ...more });
  return { ...all, mine, look };
}
const addShow = (world, extra) => put(world, show(world, "Pioneer One"), { wanted: true, seasons: [1], ...extra });

test("the list says what you want to know, the good ones first", async (t) => {
  const { look } = await begin(t);
  const { answer } = await look();
  assert.equal(answer.title, "Nosferatu");
  const [first] = answer.copies;
  assert.deepEqual(first, {
    id: 1, name: "Nosferatu.1922.1080p.BluRay.x264-GOOD", quality: "1080p Blu-ray", video: "H.264", language: null, episodes: null,
    bytes: 8.4 * 1024 ** 3, size: "8.4 GB", seeders: 512, warning: null,
  });
  assert.deepEqual(answer.copies.map(({ quality, video, language, warning }) => [quality, video, language, warning]), [
    ["1080p Blu-ray", "H.264", null, null], // it has a reason about the one you have, and that doesn't count
    ["1080p web", "H.265", null, null],
    ["4K Remux", "H.265", null, "Not a quality that you asked for."],
    ["1080p Blu-ray", "H.264", "German", "Not in the language that you asked for."],
    ["1080p web", "H.265", null, "Nobody is sharing it right now, so it won't download."],
    ["720p Blu-ray", "H.264", null, "Not a quality that you asked for."],
  ], "and a whole disc isn't on it, because Radarr can't use that");
});

test("no key and no address of a site ever gets to the page", async (t) => {
  const { look } = await begin(t);
  assert.doesNotMatch(JSON.stringify((await look()).answer), /passkey|https?:|guid/);
});

test("only copies that you can use", async (t) => {
  const { world, look } = await begin(t);
  const one = { quality: "WEBDL-1080p", resolution: 1080, gigabytes: 2, seeders: 5, rejections: [] };
  world.copies = [
    { ...one, name: "FINE" },
    { ...one, name: "OTHER-FILM", rejections: ["Wrong movie"] },
    { ...one, name: "NOT-ALLOWED", refused: true },
    { ...one, name: "NO-TORRENT", protocol: "usenet" },
    { ...one, name: "NEW-REASON", rejections: ["Something nobody has seen before", "Existing file on disk is of equal or higher preference: WEBDL-1080p"] },
    { ...one, name: "NO-COUNT", seeders: undefined, quality: "Unknown", resolution: 0 },
  ];
  const { answer } = await look();
  assert.deepEqual(answer.copies.map(({ name, warning }) => [name.slice(15), warning]), [["FINE", null], ["NO-COUNT", null], ["NEW-REASON", "Something nobody has seen before."]]);
  assert.equal(answer.copies[1].quality, "Quality unknown");
  assert.equal(answer.copies[1].seeders, null);
});

test("English and another language: it says both. Only English is what you expect, so that says nothing", async (t) => {
  const { world, look } = await begin(t);
  const one = { quality: "WEBDL-1080p", resolution: 1080, gigabytes: 2, seeders: 5, rejections: [] };
  const lists = [["English", "Italian"], ["Italian"], ["English"], ["Unknown"], ["French", "English", "German"]];
  world.copies = lists.map((names, i) => ({ ...one, name: `NUMBER-${i}`, languages: names.map((name, id) => ({ id, name })) }));
  const { answer } = await look();
  assert.deepEqual(answer.copies.map((copy) => copy.language), ["English and Italian", "Italian", null, null, "French, English, and German"]);
});

test("every site gets asked once, also when you come back, and again when you say so", async (t) => {
  const { world, look } = await begin(t);
  world.slowSites = 50;
  await Promise.all([look(), look()]);
  await look();
  assert.equal(world.searched, 1);
  await look({ again: true });
  assert.equal(world.searched, 2);
});

test("a search that goes wrong says why, and the next one starts from nothing", async (t) => {
  const { world, look } = await begin(t);
  world.moods.radarr = "closed";
  assert.match((await look()).answer.error, /^Radarr doesn't answer/);
  delete world.moods.radarr;
  assert.equal((await look()).answer.copies.length, 6);
});

test("nothing found is an empty list. Something that isn't there says so", async (t) => {
  const { world, look, ask } = await begin(t);
  world.copies = [];
  assert.deepEqual((await look()).answer.copies, []);
  assert.equal((await ask("/api/copies", { kind: "movie", number: 19 })).answer.error, "It isn't in Radarr anymore.");
  assert.match((await ask("/api/copies", { kind: "constructor", number: 19 })).answer.error, /^That app isn't connected yet/);
});

test("a show: a season, or one episode of it", async (t) => {
  const { ask, world } = await begin(t);
  addShow(world);
  const { answer } = await ask("/api/copies", pioneer);
  assert.equal(answer.season, 1);
  assert.deepEqual(answer.seasons, [{ number: 1, missing: true }]);
  assert.deepEqual(answer.copies.map((one) => one.episodes), ["Episodes 1 to 6", "Episode 3", "Episodes 1 to 6"]);
});

test("with more seasons you start at the one that isn't complete, and you can pick another", async (t) => {
  const { ask, world } = await begin(t);
  put(world, show(world, "One Step Beyond"), { wanted: true, seasons: [1, 3], have: 22 });
  const beyond = { kind: "show", number: 76479 };
  assert.equal((await ask("/api/copies", beyond)).answer.season, 3);
  assert.equal((await ask("/api/copies", { ...beyond, season: 1 })).answer.season, 1);
  assert.equal((await ask("/api/copies", { ...beyond, season: 9 })).answer.season, 3);
});

test("nothing found because no site works: say that, and look for real the next time", async (t) => {
  const { world, look } = await begin(t);
  world.copies = [];
  world.setup.radarr.complaints = [{ source: "IndexerSearchCheck", type: "error", message: "No indexers available" }];
  assert.match((await look()).answer.error, /^(None of Radarr's search sites|Radarr has no search sites that) work/);
  delete world.copies;
  assert.equal((await look()).answer.copies.length, 6);
});

test("what's wrong with a copy: probably a fake, leaked early, or not the size that you set", async (t) => {
  const { world, ask, look } = await begin(t);
  addShow(world);
  const one = { quality: "WEBDL-1080p", resolution: 1080, gigabytes: 2, seeders: 900 };
  world.copies = [{ ...one, name: "FAKE", rejections: ["Full season release rejected. All episodes haven't aired yet."] }, { ...one, name: "SCR", quality: "DVDSCR", resolution: 480, rejections: [] }];
  const { copies } = (await ask("/api/copies", pioneer)).answer;
  assert.match(copies.find((copy) => /FAKE/.test(copy.name)).warning, /probably a fake/);
  assert.equal(copies.find((copy) => /SCR/.test(copy.name)).quality, "480p leaked early");

  // Smaller than your minimum says nothing about how it looks. So the list doesn't either.
  const sharp = { quality: "Bluray-2160p", resolution: 2160, seeders: 110 };
  world.copies = [
    { ...sharp, name: "SMALL", gigabytes: 5.7, rejections: ["5.7 GB is smaller than minimum allowed 11.6 GB (for 1h 56m)", "Bluray-2160p is not wanted in profile"] },
    { ...sharp, name: "BIG", gigabytes: 70, rejections: ["70.0 GB is larger than maximum allowed 45.3 GB (for 1h 56m)"] },
  ];
  assert.deepEqual((await look()).answer.copies.map((copy) => copy.warning), ["Smaller than your minimum size. Not a quality that you asked for.", "Bigger than your size limit."]);
});

test("only the seasons that you asked for, or that you have", async (t) => {
  const { ask, world } = await begin(t);
  const beyond = { kind: "show", number: 76479 };
  const mine = put(world, show(world, "One Step Beyond"), { wanted: true, seasons: [1] });
  assert.deepEqual((await ask("/api/copies", beyond)).answer.seasons.map((one) => one.number), [1]);
  mine.seasons = [];
  assert.match((await ask("/api/copies", beyond)).answer.error, /^You haven't added a season/);
});

test("the page has the same menu as the others", async () => {
  const read = (name) => readFile(new URL(`../public/${name}`, import.meta.url), "utf8");
  const menuOf = async (name) => /<nav[^>]*>(.*?)<\/nav>/s.exec(await read(name))[1].replace(' aria-current="page"', "");
  assert.equal(await menuOf("copies.html"), await menuOf("index.html"));
  assert.ok((await read("copies.js")).includes('import "./newer.js";'));
});

test("you deleted it and added it again: the list is a new one", async (t) => {
  const { world, look } = await begin(t);
  const { copies } = (await look()).answer;
  world.list = [];
  put(world, movie(world, "Night of the Living Dead"), { wanted: true }); // so Nosferatu gets another number in Radarr
  put(world, movie(world, "Nosferatu"), { wanted: true });
  assert.equal((await look()).answer.copies.length, copies.length);
});
