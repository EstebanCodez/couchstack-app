// A newer qBittorrent or Jellyfin: you hear about it, and a button gets it. Nothing in here is installed for real.
import assert from "node:assert/strict";
import { test } from "node:test";
import { startAll } from "../fakes/all.js";
import { Problem } from "../server/apps.js";
import { findNewer, update } from "../server/versions.js";

const old = () => ({
  qbittorrent: { mine: "5.3.1", all: ["5.3.10", "5.3.2", "5.3.1"] },
  jellyfin: { mine: "12.4.0", all: ["12.4", "12.3", "10.11.11"] },
});

async function begin(t, change = {}, options) {
  const all = await startAll(t, options);
  const { world, ask } = all;
  world.versions = { ...old(), ...change };
  const look = async (type) => (await ask("/api/checkup", {})).answer.find((one) => one.id === `newer.${type}`);
  return { ...all, look, press: (type) => ask("/api/fix", { id: `newer.${type}` }) };
}

test("a newer qBittorrent: the card can wait, and one click closes it, gets it and opens it again", async (t) => {
  const { world, look, press } = await begin(t);
  const card = await look("qbittorrent");
  assert.deepEqual([card.status, card.later, card.wrong, card.button], ["problem", true, "qBittorrent 5.3.10 is out.", "Update qBittorrent"]); // 10 comes after 2
  assert.equal((await press("qbittorrent")).answer.status, "ok");
  assert.deepEqual([world.updated, world.moods.qbittorrent], [["qbittorrent 5.3.10"], undefined]);
});

test("12.4 and 12.4.0 are the same one, and an older list says nothing", async (t) => {
  const { world, look } = await begin(t);
  assert.equal((await look("jellyfin")).status, "ok");
  world.versions.jellyfin.mine = "12.5.0"; // you got it from its website, and Windows doesn't have it yet
  assert.equal((await look("jellyfin")).status, "ok");
});

test("which one is newer? 5.3.10 comes after 5.3.9, and a zero at the end means nothing", async () => {
  const newer = async (mine, theirs, address = "http://127.0.0.1:8080") =>
    (await findNewer({ qbittorrent: { address }, pc: { versionOf: async () => mine, allVersions: async () => [theirs] } }, "qbittorrent"))?.version;
  for (const [mine, theirs, answer] of [["5.3.9", "5.3.10", "5.3.10"], ["5.3.10", "5.3.9"], ["5.4", "5.4.0"], ["5.4.0", "5.4"], ["5.9.9", "5.10", "5.10"]]) {
    assert.equal(await newer(mine, theirs), answer, `${mine} and ${theirs}`);
  }
  assert.equal(await newer("5.3.1", "5.3.2", "http://192.168.1.20:8080"), undefined); // that one is on another PC
});

test("a newer Jellyfin: not while somebody watches", async (t) => {
  const { world, press } = await begin(t, { jellyfin: { mine: "12.3.0", all: ["12.4", "12.3"] } });
  world.isWatching = true;
  const { answer } = await press("jellyfin");
  assert.match(answer.error, /^Somebody is watching something/);
  assert.equal(world.updated, undefined);
  Object.assign(world, { isWatching: false, startsSlowly: true });
  assert.equal((await press("jellyfin")).answer.status, "ok");
  assert.equal(world.moods.jellyfin, undefined, "it says that it worked, and Jellyfin isn't back yet");
  assert.deepEqual(world.updated, ["jellyfin 12.4"]);
});

test("we never tried Couchstack with a 13: then it waits. And from a 10 to a 12 is a big step, so that's up to you", async (t) => {
  const { world, look, press } = await begin(t, { jellyfin: { mine: "12.4.0", all: ["13.0", "12.4"] } });
  assert.equal((await look("jellyfin")).status, "ok");
  world.versions.jellyfin.mine = "10.11.5";
  const card = await look("jellyfin");
  assert.deepEqual([card.wrong, card.button, card.address], ["Jellyfin 12.4 is out.", undefined, "https://jellyfin.org/"]);
  await press("jellyfin");
  assert.equal(world.updated, undefined);
});

test("you click No when Windows asks: nothing changed, and qBittorrent is open again", async (t) => {
  const { world, press, look } = await begin(t);
  world.saysNo = new Problem("Nothing was updated. Try again, and click Yes when Windows asks.");
  assert.match((await press("qbittorrent")).answer.error, /^Nothing was updated/);
  for (let i = 0; i < 100 && world.moods.qbittorrent; i++) await new Promise((done) => setTimeout(done, 20));
  assert.equal(world.moods.qbittorrent, undefined);
  assert.equal((await look("qbittorrent")).status, "problem");
});

test("qBittorrent doesn't want to close: then nothing gets installed over it", async (t) => {
  const { world } = await begin(t);
  world.staysOpen = true;
  const app = { type: "qbittorrent", name: "qBittorrent", address: world.addresses.qbittorrent, key: "pretend-key" };
  const pc = { versionOf: async () => "5.3.1", allVersions: async () => ["5.3.2"], isOpen: async () => true, update: async () => assert.fail("it's still open") };
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  let problem;
  const going = update({ qbittorrent: app, pc }, "qbittorrent").catch((error) => (problem = error));
  for (let i = 0; i < 200 && !problem; i++) {
    t.mock.timers.tick(1000);
    await new Promise((done) => setImmediate(done));
  }
  await going;
  assert.match(problem?.message ?? "", /^qBittorrent doesn't close/);
});

test("Windows doesn't know, it isn't on this PC, or it's in the VPN box: then there's no card", async (t) => {
  const { world, look } = await begin(t, { qbittorrent: { mine: null, all: ["5.3.2"] }, jellyfin: { mine: "12.3.0", all: [] } });
  for (const type of ["qbittorrent", "jellyfin"]) assert.equal((await look(type)).status, "ok");
  world.versions = undefined; // no winget on this PC
  for (const type of ["qbittorrent", "jellyfin"]) assert.equal((await look(type)).status, "ok");
  const box = await begin(t, {}, { box: {} });
  assert.equal((await box.look("qbittorrent"))?.status ?? "ok", "ok");
});

test("it asks Windows once a day, and not every time you look", async (t) => {
  const { world, look } = await begin(t);
  for (let i = 0; i < 3; i++) await look("qbittorrent");
  assert.equal(world.lists, 2); // one for each of the two
});

test("you hear it from Windows, once for each version, and not while you're still setting up", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const { world, quiet } = await begin(t);
  const hour = async () => {
    t.mock.timers.tick(60 * 60_000);
    await quiet();
  };
  for (let i = 0; i < 3; i++) await hour();
  const about = () => world.told.filter((one) => / is out$/.test(one));
  assert.deepEqual(about(), ["qBittorrent 5.3.10 is out"]);
  const second = await begin(t, {}, { fresh: true });
  await second.ask("/api/find", {}); // the five are connected, and setup isn't over
  t.mock.timers.tick(60 * 60_000);
  await second.quiet();
  assert.deepEqual((second.world.told ?? []).filter((one) => / is out$/.test(one)), []);
});
