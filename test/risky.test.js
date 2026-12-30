import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { startAll } from "../fakes/all.js";
import { emptyPC } from "../fakes/empty.js";
import { connectAll } from "../fakes/settings.js";

async function start(t) {
  const all = await startAll(t);
  connectAll(all.world);
  const look = async (id) => (await all.ask("/api/checkup", {})).answer.find((one) => one.id === id);
  const press = async () => (await all.ask("/api/fix", { id: "risky" })).answer;
  return { ...all, look, press };
}

test("a new qBittorrent blocks nothing: it can wait, and one click blocks programs and .zip files", async (t) => {
  const { look, press, world } = await start(t);
  Object.assign(world.network, { excluded_file_names_enabled: false, excluded_file_names: "" });
  const card = await look("risky");
  assert.deepEqual([card.status, card.later], ["problem", true]);
  assert.equal((await press()).status, "ok");
  assert.equal(world.network.excluded_file_names_enabled, true);
  const list = world.network.excluded_file_names.split("\n");
  for (const name of ["*.exe", "*.lnk", "*.zip", "*.iso"]) assert.ok(list.includes(name), name);
  for (const kind of ["mkv", "mp4", "avi", "ts", "srt", "sub", "idx", "ass", "mp3", "jpg", "nfo", "com"]) assert.ok(!list.includes(`*.${kind}`), kind);
  assert.equal(world.network.save_path, "C:\\data\\downloads"); // your other settings stay
});

test("your own list is fine, also with capitals, spaces and lines like Windows makes them", async (t) => {
  const { look, world } = await start(t);
  world.network.excluded_file_names = "*sample.mkv\r\n *.EXE \r\n";
  assert.equal((await look("risky")).status, "ok");
});

test("your own list is switched off, or lets programs in: the button keeps what's on it, and nothing gets on it twice", async (t) => {
  for (const isOn of [false, true]) {
    const { look, press, world } = await start(t);
    Object.assign(world.network, { excluded_file_names_enabled: isOn, excluded_file_names: "*sample.mkv\n*.zip" });
    assert.equal((await look("risky")).status, "problem");
    assert.equal((await press()).status, "ok");
    const list = world.network.excluded_file_names.split("\n");
    assert.deepEqual(list.slice(0, 2), ["*sample.mkv", "*.zip"]);
    assert.equal(new Set(list).size, list.length);
  }
});

test("qBittorrent says yes and does nothing: then it's still a problem", async (t) => {
  const { press, world } = await start(t);
  Object.defineProperty(world.network, "excluded_file_names_enabled", { get: () => false, set() {}, enumerable: true });
  assert.equal((await press()).status, "problem");
});

// The big button, on a PC where only these are missing.
async function setItUp(t, missing, more) {
  const you = { name: "sam", password: "correcthorse" };
  const all = await startAll(t, { fresh: true });
  emptyPC(all.world, missing);
  if (missing) all.world.setup.jellyfin.who = you; // you had that one already, with the same password
  Object.assign(all.world.network, { excluded_file_names_enabled: false, excluded_file_names: "", ...more });
  await all.ask("/api/fresh", { ...you, drive: "D:" });
  let now;
  do {
    await wait(20);
    now = (await all.ask("/api/fresh")).answer;
  } while (now.busy);
  assert.deepEqual(now.steps.filter((step) => step.state !== "done"), []);
  return all;
}

test("the big button turns it on in a new qBittorrent", async (t) => {
  const { world } = await setItUp(t);
  assert.equal(world.network.excluded_file_names_enabled, true);
});

test("your PC restarted halfway, so we don't remember that we installed it: its settings still show that", async (t) => {
  const { world } = await setItUp(t, ["radarr"], { current_network_interface: "not-picked-yet" });
  assert.equal(world.network.excluded_file_names_enabled, true);
});

test("did you have qBittorrent already? Then the big button leaves that to you, and Setup says it", async (t) => {
  const { ask, world } = await setItUp(t, ["radarr"]);
  assert.equal(world.network.excluded_file_names_enabled, false);
  assert.equal((await ask("/api/checkup", {})).answer.find((one) => one.id === "risky").status, "problem");
});

test("Prowlarr dropped a site: it says which one, that it may not be safe, and how to delete it", async (t) => {
  const { look, world } = await start(t);
  world.setup.prowlarr.complaints.push({ source: "IndexerNoDefinitionCheck", type: "error", message: "Indexers have no definition and will not work: Example." });
  const card = await look("complaints-prowlarr");
  assert.equal(card.wrong, "Prowlarr dropped one of your search sites.");
  assert.match(card.why, /^The site may be gone or unsafe, so delete it\. Prowlarr says: .*: Example\.$/);
  assert.match(card.steps[0], /Delete/);
  assert.ok(!card.later);
});
