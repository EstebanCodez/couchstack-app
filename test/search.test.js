import test from "node:test";
import assert from "node:assert/strict";
import { startAll } from "../fakes/all.js";
import { movie, put } from "../fakes/world.js";
import { ask as askApp } from "../server/apps.js";
import { posterOf } from "../server/radarr.js";

const titles = (reply) => reply.answer.found.map((one) => one.title);

test("one search finds movies and shows", async (t) => {
  const { ask } = await startAll(t);
  const reply = await ask("/api/search?q=phantom");
  assert.equal(reply.number, 200);
  assert.equal(reply.answer.found.length, 5);
  assert.ok(titles(reply).includes("The Phantom Carriage"));
  assert.ok(titles(reply).includes("The Phantom Empire"));
  assert.deepEqual(reply.answer.found.map((one) => one.year).sort(), [1921, 1925, 1935, 1953, 1961]);
});

test("exactly what you typed comes first", async (t) => {
  const { ask, world } = await startAll(t);
  world.movies.unshift({ number: 1, title: "Nosferatu and Friends", year: 1930, minutes: 80, poster: null });
  assert.deepEqual(titles(await ask("/api/search?q=nosferatu")), ["Nosferatu", "Nosferatu and Friends"]);
  assert.equal(titles(await ask("/api/search?q=the phantom empire"))[0], "The Phantom Empire");
  world.movies.unshift({ number: 2, title: "Phantom Empire Strikes", year: 1931, minutes: 80, poster: null });
  assert.equal(titles(await ask("/api/search?q=phantom empire"))[0], "The Phantom Empire"); // many people leave out "the"
});

test("a movie on your list says so", async (t) => {
  const { ask, world } = await startAll(t);
  put(world, movie(world, "Nosferatu"));
  const { answer } = await ask("/api/search?q=nosferatu");
  assert.equal(answer.found[0].added, true);
});

test("an empty search gets a sentence, and never reaches the apps", async (t) => {
  const { ask } = await startAll(t);
  const { number, answer } = await ask("/api/search?q=%20");
  assert.equal(number, 400);
  assert.equal(answer.error, "Type a title first.");
});

test("Radarr closed: shows still come up, and it says who is missing", async (t) => {
  const { ask, world } = await startAll(t);
  world.moods.radarr = "closed";
  const reply = await ask("/api/search?q=phantom");
  assert.deepEqual(titles(reply), ["The Phantom Empire"]);
  assert.match(reply.answer.problems[0], /^(Can't search for movies right now|Radarr doesn't answer\. Give it two minutes)\./);
});

test("both closed: one clear answer about both", async (t) => {
  const { ask, world } = await startAll(t);
  world.moods = { radarr: "closed", sonarr: "closed" };
  const { number, answer } = await ask("/api/search?q=phantom");
  assert.equal(number, 502);
  assert.match(answer.error, /^(Can't search right now\.$|Radarr doesn't answer.*Sonarr doesn't answer)/);
});

test("a wrong key is called a wrong key", async (t) => {
  const { ask } = await startAll(t, { key: "old-key" });
  const { answer } = await ask("/api/search?q=phantom");
  assert.match(answer.error, /Radarr doesn't accept the saved key/);
});

test("an app that says no in its own words, and one that takes too long", async (t) => {
  const { apps, world } = await startAll(t);
  const radarr = { ...apps[0], key: "pretend-key" };
  const { number } = put(world, movie(world, "Nosferatu"));
  await assert.rejects(askApp(radarr, "/api/v3/movie", { method: "POST", send: { tmdbId: number } }), { message: "This movie has already been added" });
  world.moods.radarr = "slow";
  await assert.rejects(askApp(radarr, "/api/v3/movie", { seconds: 0.1 }), /Radarr is taking too long/);
});

test("a poster comes in a small size, and a movie without one is fine", () => {
  const picture = (coverType) => ({ coverType, remoteUrl: `https://image.tmdb.org/t/p/original/${coverType}.jpg` });
  assert.equal(posterOf({ images: [picture("fanart"), picture("poster")] }), "https://image.tmdb.org/t/p/w342/poster.jpg");
  assert.equal(posterOf({ images: [picture("fanart")] }), null);
});

test("rubbish from an app doesn't break anything", async (t) => {
  const { ask, world } = await startAll(t);
  world.moods.radarr = "rubbish";
  const { answer } = await ask("/api/search?q=phantom");
  assert.match(answer.problems[0], /unexpected answer/);
  world.moods = {};
  assert.equal((await ask("/api/search?q=phantom")).answer.problems.length, 0);
});

test('"and" is the same as "&", so what you typed still goes on top', async (t) => {
  const { ask, world } = await startAll(t);
  const two = ["Salt & Pepper Again", "Salt & Pepper"];
  world.movies.unshift(...two.map((title, i) => ({ number: i + 1, title, year: 1930, minutes: 80, poster: null })));
  for (const typed of ["salt and pepper", "salt & pepper"]) {
    assert.deepEqual(titles(await ask(`/api/search?q=${encodeURIComponent(typed)}`)), two.toReversed(), typed);
  }
});
