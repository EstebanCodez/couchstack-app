import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { openSettings } from "../server/settings.js";
import { makeUpdate } from "../server/update.js";

// A pretend installer, and an app that nobody is using. more changes one of them.
function make(more = {}) {
  const done = [];
  const updates = more.updates ?? {};
  const installer = {
    download: async (tell) => { done.push("download"); tell(47); },
    restart: async (quietly) => { done.push(quietly ? "restart quietly" : "restart"); },
    ...more.installer,
  };
  const made = makeUpdate({
    newer: async () => ({ version: "0.2.0", link: "https://example.com/" }),
    isBusy: () => false, isQuiet: () => true, patience: 5,
    save: async () => done.push(`tried ${updates.tried}`),
    ...more, updates, installer,
  });
  return { done, updates, byItself: made.byItself, look: made["GET /api/newer"], click: made["POST /api/update"], read: made["GET /api/updates"], choose: (isOn) => made["POST /api/updates"]({ body: { isOn } }) };
}

test("it updates by itself when nobody is using the app", async (t) => {
  t.mock.method(console, "error", () => {});
  const { done, byItself } = make();
  await byItself();
  assert.deepEqual(done, ["download", "tried 0.2.0", "restart quietly"]);
});

test("the window is open? Then it only gets the file, once, and waits", async (t) => {
  t.mock.method(console, "error", () => {});
  let quiet = false;
  const { done, byItself, look } = make({ isQuiet: () => quiet });
  await byItself();
  await byItself();
  assert.deepEqual(done, ["download"]);
  assert.equal((await look()).step, null); // the button is still there for you
  quiet = true;
  await byItself();
  assert.deepEqual(done, ["download", "tried 0.2.0", "restart quietly"]);
});

test("it waits while Set it all up is busy", async () => {
  const { done, byItself } = make({ isBusy: () => true });
  await byItself();
  assert.deepEqual(done, ["download"]);
});

test("off is off", async () => {
  const { done, byItself, choose, read } = make();
  assert.equal(read().isOn, true); // nobody chose yet, so it's on
  assert.equal((await choose(false)).isOn, false);
  done.length = 0;
  await byItself();
  assert.deepEqual(done, []);
});

test("you turn it off halfway? Then it doesn't install", async () => {
  const updates = {};
  const { done, byItself } = make({ updates, installer: { download: async () => { updates.isOff = true; } } });
  await byItself();
  assert.deepEqual(done, []);
});

test("it tries each version once, so a bad one can't close your app again and again", async (t) => {
  t.mock.method(console, "error", () => {});
  const updates = { tried: "0.2.0" }; // that was before the app started again
  const { done, byItself } = make({ updates });
  await byItself();
  assert.deepEqual(done, []);
  const next = make({ updates, newer: async () => ({ version: "0.3.0" }) });
  await next.byItself();
  assert.deepEqual(next.done, ["download", "tried 0.3.0", "restart quietly"]);
});

test("no internet? It stays quiet, and tries again an hour later", async (t) => {
  t.mock.method(console, "error", () => {});
  t.mock.timers.enable({ apis: ["Date"] });
  let tries = 0;
  const { byItself, look, updates } = make({ installer: { download: async () => { tries++; throw new Error("net::ERR_INTERNET_DISCONNECTED"); } } });
  await byItself();
  await byItself();
  assert.equal(tries, 1);
  assert.equal((await look()).problem, null); // you didn't ask for anything, so there's nothing to tell you
  assert.equal(updates.tried, undefined);
  t.mock.timers.tick(61 * 60_000);
  await byItself();
  assert.equal(tries, 2);
});

test("you click while it's getting the file? Then you both wait for the same one, and the window opens again", async (t) => {
  t.mock.method(console, "error", () => {});
  let arrive;
  const done = [];
  const installer = { download: () => { done.push("download"); return new Promise((ok) => (arrive = ok)); }, restart: async (quietly) => { done.push(quietly ? "restart quietly" : "restart"); } };
  const { byItself, click } = make({ installer, patience: 10_000 });
  const working = byItself();
  await wait(5);
  assert.equal((await click()).step, "getting");
  arrive();
  await working;
  await wait(5);
  assert.deepEqual(done, ["download", "restart"]);
});

test("you open the window at the last moment? Then it doesn't close on you", async () => {
  let quiet = true;
  const updates = {};
  const { byItself, done } = make({ updates, isQuiet: () => quiet, save: async () => { quiet = false; } });
  await byItself();
  assert.deepEqual(done, ["download"]);
  assert.equal(updates.tried, null); // so it may try again later
});

test("a click after it failed by itself opens the window again", async (t) => {
  t.mock.method(console, "error", () => {});
  const updates = { tried: "0.2.0", quietly: true };
  const { click, done, byItself } = make({ updates });
  await click();
  await wait(20);
  assert.equal(done.at(-1), "restart");
  assert.equal(updates.quietly, false);
  done.length = 0;
  await byItself();
  assert.deepEqual(done, []); // and it still doesn't try that one again by itself
});

test("a click works too when your drive is full", async (t) => {
  t.mock.method(console, "error", () => {});
  const { click, done } = make({ updates: { quietly: true }, save: async () => { throw new Error("full"); } });
  await click();
  await wait(20);
  assert.deepEqual(done, ["download", "restart"]);
});

test("Windows doesn't want to start it? Then that wasn't a try, and it tries again a day later", async (t) => {
  t.mock.method(console, "error", () => {});
  t.mock.timers.enable({ apis: ["Date"] });
  let tries = 0;
  const { byItself, updates } = make({ installer: { restart: async () => { tries++; throw new Error("spawn EACCES"); } } });
  await byItself();
  assert.equal(updates.tried, null);
  t.mock.timers.tick(2 * 60 * 60_000);
  await byItself();
  assert.equal(tries, 1);
  t.mock.timers.tick(23 * 60 * 60_000);
  await byItself();
  assert.equal(tries, 2);
});

test("GitHub has a newer one than we knew? Then it remembers the one it installs", async (t) => {
  t.mock.method(console, "error", () => {});
  const { byItself, updates } = make({ installer: { download: async () => "0.3.0" } });
  await byItself();
  assert.deepEqual(updates, { tried: "0.3.0", quietly: true });
});

test("your choice can't be saved? Then nothing changes", async () => {
  const { choose, read } = make({ updates: { isOff: true, tried: "0.2.0" }, save: async () => { throw new Error("full"); } });
  await assert.rejects(choose(true));
  assert.equal(read().isOn, false);
});

test("your choice is still there the next time", async () => {
  const folder = await mkdtemp(path.join(tmpdir(), "couchstack-"));
  const first = await openSettings(folder);
  assert.deepEqual(first.updates, {});
  first.updates.isOff = true;
  await first.saveUpdates();
  assert.equal((await openSettings(folder)).updates.isOff, true);
});

test("in your browser there's nothing to choose, and nothing happens", async () => {
  const made = makeUpdate({ newer: async () => ({ version: "0.2.0" }), isBusy: () => false, isQuiet: () => true });
  await made.byItself();
  assert.equal(made["GET /api/updates"]().canInstall, false);
});
