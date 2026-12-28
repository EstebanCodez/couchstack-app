// The Library page: what's on it, and what you see when you click one.
import assert from "node:assert/strict";
import test from "node:test";
import { startAll } from "../fakes/all.js";
import { movie, put, show } from "../fakes/world.js";
import { inBytes } from "../server/words.js";

const GB = 1024 ** 3;
const here = (world, extra) => put(world, movie(world, "Nosferatu"), { wanted: true, stage: "here", ...extra });

test("only what's on your drive is in your library", async (t) => {
  const { ask, world } = await startAll(t);
  here(world);
  put(world, movie(world, "Metropolis"), { wanted: true }); // still looking
  put(world, show(world, "Pioneer One"), { wanted: true, seasons: [1], stage: "here", unseen: true });
  const { answer } = await ask("/api/library");
  assert.deepEqual(answer.items.map(({ title, size, episodes }) => [title, size, episodes]), [
    ["Nosferatu", "8 GB", undefined],
    ["Pioneer One", "7.2 GB", 6],
  ]);
  assert.equal(answer.size, "15 GB");
  assert.match(answer.items[0].link, /id=page-of-653$/);
  assert.equal(answer.items[1].link, null, "Jellyfin hasn't seen this one yet");
  assert.deepEqual(answer.notes, []);
});

test("one app is closed: you still see the rest, and what's missing", async (t) => {
  const { ask, world } = await startAll(t);
  here(world);
  world.moods.sonarr = "closed";
  world.moods.jellyfin = "newkey";
  const { answer } = await ask("/api/library");
  assert.equal(answer.items.length, 1);
  assert.equal(answer.items[0].link, undefined, "we don't know, so don't say that Jellyfin doesn't have it");
  assert.match(answer.notes[0].words, /^Sonarr doesn't answer/);
  assert.match(answer.notes[1].words, /^Jellyfin says the key is wrong/);
});

test("without Jellyfin, or without Sonarr, the page works too", async (t) => {
  for (const without of ["jellyfin", "sonarr", "qbittorrent"]) {
    const { ask, world } = await startAll(t, { without });
    here(world);
    const { answer } = await ask("/api/library");
    assert.equal(answer.items.length, 1);
    assert.deepEqual(answer.notes, []);
    assert.equal((await ask("/api/library/item?kind=movie&number=653")).answer.quality, "1080p");
  }
});

test("click one: how sharp it is, and is it still seeding?", async (t) => {
  const { ask, world } = await startAll(t);
  const item = here(world, { lines: 2160 });
  const look = async () => (await ask("/api/library/item?kind=movie&number=653")).answer;
  assert.deepEqual(await look(), { quality: "4K", seeding: true });
  world.stopped = ["pretend1"];
  assert.deepEqual(await look(), { quality: "4K", seeding: false });
  item.byHand = true; // you put this file there yourself, so there's no download
  assert.deepEqual(await look(), { quality: "4K", seeding: null });
  world.moods.qbittorrent = "closed";
  assert.equal((await look()).quality, "4K");
});

test("sizes the way Windows writes them", () => {
  const sizes = [[0, "1 MB"], [740 * 1024 ** 2, "740 MB"], [GB, "1 GB"], [8.04 * GB, "8 GB"], [9.96 * GB, "10 GB"], [84.4 * GB, "84 GB"], [1023.9 * 1024 ** 2, "1 GB"]];
  for (const [bytes, words] of sizes) assert.equal(inBytes(bytes), words);
});
