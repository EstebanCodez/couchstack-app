// A download that's done. The apps only look for that once a minute, so your page tells them to do it now.
import assert from "node:assert/strict";
import { test } from "node:test";
import { startAll } from "../fakes/all.js";

test("it's all downloaded: Radarr and Sonarr look right away, and not every time you ask", async (t) => {
  const { ask, world } = await startAll(t);
  const now = t.mock.method(Date, "now", () => 1_000_000);
  const hurry = async (kind, isIn = false) => {
    world.askedRadarr = world.askedSonarr = world.refreshed = false;
    const { number } = await ask("/api/hurry", { kind, isIn });
    assert.equal(number, 200);
    return [world.askedRadarr, world.askedSonarr, world.refreshed];
  };
  assert.deepEqual(await hurry("movie"), [true, false, false]);
  assert.deepEqual(await hurry("show"), [false, true, false]); // that's another app, so it doesn't have to wait
  assert.deepEqual(await hurry("movie"), [false, false, false]); // your page and your phone both tell us, every five seconds
  now.mock.mockImplementation(() => 1_016_000);
  assert.deepEqual(await hurry("movie"), [true, false, false]);
});

test("it's in: Jellyfin looks right away. Is it doing that already? Then it isn't told again, or it would start all over", async (t) => {
  const { ask, world } = await startAll(t);
  world.setup.jellyfin.isLooking = true;
  await ask("/api/hurry", { kind: "movie", isIn: true });
  assert.equal(world.refreshed, undefined);
  world.setup.jellyfin.isLooking = false;
  const now = Date.now();
  t.mock.method(Date, "now", () => now + 16_000);
  await ask("/api/hurry", { kind: "movie", isIn: true });
  assert.equal(world.refreshed, true);
});

test("there's no Jellyfin: then there's nobody to tell", async (t) => {
  const { ask, world } = await startAll(t, { without: "jellyfin" });
  assert.deepEqual(await ask("/api/hurry", { kind: "show", isIn: true }), { number: 200, answer: {} });
  assert.equal(world.askedSonarr, undefined);
});
