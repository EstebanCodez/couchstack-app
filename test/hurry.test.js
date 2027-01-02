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

test("a new episode of a show you have: Jellyfin looks once, and again for the next one", async (t) => {
  const { ask, world } = await startAll(t);
  const start = Date.now();
  const clock = t.mock.method(Date, "now");
  // When it's now, and when the newest file got here. Both in seconds.
  const looks = async (now, came) => {
    clock.mock.mockImplementation(() => start + now * 1000);
    world.refreshed = false;
    await ask("/api/hurry", { isIn: true, came: new Date(start + came * 1000).toISOString() });
    return world.refreshed;
  };
  assert.equal(await looks(60, 0), true);
  for (const now of [80, 600, 3000]) assert.equal(await looks(now, 0), false, "it looked after that one got here");
  assert.equal(await looks(3100, 3050), true);
  assert.equal(await looks(3120, 3050), false);
  world.setup.jellyfin.isLooking = true; // it's in the middle of it, and you can't see if it had this one
  assert.equal(await looks(3200, 3180), false);
  world.setup.jellyfin.isLooking = false;
  assert.equal(await looks(3500, 3180), true, "then it's told once it's done, however long that took");
});
