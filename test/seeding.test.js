// Seeding stops by itself after five minutes. Then the download has to go, and the movie has to stay.
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import { startAll } from "../fakes/all.js";
import { connectAll } from "../fakes/settings.js";
import { movie, put, show } from "../fakes/world.js";
import { bringBack, remove } from "../server/library.js";
import { stopSeeding } from "../server/seeding.js";
import { start } from "../server/server.js";

const boxOf = (world, app) => world.setup[app].links.find((one) => one.implementation === "QBittorrent");
const limitOf = ({ network }) => (network.max_seeding_time_enabled ? network.max_seeding_time : null);

// run does what your app does once a minute. saved is what's on your drive.
async function setUp(t, seeding = {}) {
  const { ask, world, apps } = await startAll(t);
  connectAll(world);
  put(world, movie(world, "Nosferatu"), { wanted: true, stage: "here" });
  put(world, show(world, "Pioneer One"), { wanted: true, seasons: [1], stage: "here" });
  const stack = Object.fromEntries(apps.map((app) => [app.type, { ...app, key: "pretend-key" }]));
  const saved = [];
  const run = () => stopSeeding({ stack, seeding, save: async () => saved.push({ ...seeding }) });
  const torrents = async () => (await (await fetch(`${stack.qbittorrent.address}/api/v2/torrents/info`, { headers: { Authorization: "Bearer pretend-key" } })).json()).map((one) => one.name);
  return { ask, world, stack, seeding, saved, run, torrents };
}

test("nobody has to do anything: it stops after five minutes, the downloads go, and your library keeps everything", async (t) => {
  const { ask, world, saved, run, torrents } = await setUp(t);
  world.others = [{ hash: "abc", name: "Something of mine", state: "uploading" }];
  world.network.max_ratio_act = 3; // 3 is: delete it, with its files. qBittorrent doesn't know if your movie is safe, so it can't stay like that
  assert.equal((await torrents()).length, 3);
  await run();
  assert.equal(limitOf(world), 5);
  assert.equal(world.network.max_ratio_act, 0);
  assert.deepEqual(await torrents(), ["Something of mine"], "Radarr and Sonarr leave your own downloads alone");
  assert.equal((await ask("/api/library")).answer.items.length, 2);
  assert.deepEqual(saved, [{ isSet: true }]);
});

test("your own limit in qBittorrent stays, and nothing else changes either", async (t) => {
  const own = [
    { max_ratio_enabled: true, max_ratio: 2 },
    { max_seeding_time_enabled: true, max_seeding_time: 1440 }, // a day, and you never had the old button
    { max_seeding_time_enabled: true, max_seeding_time: 10080, max_ratio_act: 1 },
    { max_inactive_seeding_time_enabled: true, max_inactive_seeding_time: 60 },
  ];
  for (const rule of own) {
    const { world, run, seeding } = await setUp(t);
    Object.assign(world.network, rule);
    boxOf(world, "radarr").removeCompletedDownloads = false;
    const before = structuredClone(world.network);
    await run();
    assert.deepEqual(world.network, before);
    assert.equal(boxOf(world, "radarr").removeCompletedDownloads, false);
    assert.equal(seeding.isSet, true);
  }
});

test("it does this once: switch it off in qBittorrent, and it stays off", async (t) => {
  const { world, saved, run } = await setUp(t);
  await run();
  world.network.max_seeding_time_enabled = false;
  await run();
  assert.equal(limitOf(world), null);
  assert.equal(saved.length, 1);
});

test("somebody switched the cleaning up off: it goes on again, and nothing else changes", async (t) => {
  const { world, run } = await setUp(t);
  for (const app of ["radarr", "sonarr"]) boxOf(world, app).removeCompletedDownloads = false;
  const before = structuredClone(boxOf(world, "radarr"));
  await run();
  assert.deepEqual(boxOf(world, "radarr"), { ...before, removeCompletedDownloads: true });
  assert.equal(boxOf(world, "sonarr").removeCompletedDownloads, true);
});

test("one of them is closed: nothing changed anywhere, and later it still works", async (t) => {
  const { world, saved, run } = await setUp(t);
  boxOf(world, "radarr").removeCompletedDownloads = false;
  for (const app of ["sonarr", "qbittorrent"]) {
    world.moods[app] = "closed";
    await assert.rejects(run());
    delete world.moods[app];
    assert.equal(boxOf(world, "radarr").removeCompletedDownloads, false);
    assert.equal(limitOf(world), null);
  }
  assert.equal(saved.length, 0);
  await run();
  assert.equal(limitOf(world), 5);
});

test("another qBittorrent needs it too, also when you quit first. The same one with a new key doesn't", async (t) => {
  const { apps } = await startAll(t);
  const { address } = apps.find((app) => app.type === "qbittorrent");
  for (const [known, isSet] of [["http://127.0.0.1:1", false], [address, true]]) {
    const seeding = { isSet: true };
    const saved = [];
    const list = [{ type: "qbittorrent", name: "qBittorrent", address: known, key: "K" }];
    const door = start({ port: 0, apps: list, getSecret: () => "old", save: async ({ address }) => { list[0].address = address; }, seeding, saveSeeding: async () => saved.push({ ...seeding }) });
    t.after(() => door.close());
    await once(door, "listening");
    const home = `http://127.0.0.1:${door.address().port}`;
    const answer = await fetch(`${home}/api/connect`, { method: "POST", headers: { "Content-Type": "application/json", Origin: home }, body: JSON.stringify({ type: "qbittorrent", address, key: "pretend-key" }) });
    assert.equal(answer.status, 200, await answer.text());
    assert.equal(seeding.isSet, isSet);
    assert.deepEqual(saved, isSet ? [] : [{ isSet: false }]);
  }
});

test("nobody uses this qBittorrent yet: wait for that, because then nobody cleans up", async (t) => {
  const { world, stack, saved, run } = await setUp(t);
  const { links } = world.setup.radarr;
  world.setup.radarr.links = world.setup.sonarr.links = [];
  await run();
  assert.equal(limitOf(world), null);
  world.setup.radarr.links = links;
  delete stack.sonarr; // you only watch movies
  await run();
  assert.equal(limitOf(world), 5);
  assert.equal(saved.length, 1);
});

test("a second qBittorrent, for something else: that one keeps its own rules", async (t) => {
  const { world, run } = await setUp(t);
  const other = structuredClone(boxOf(world, "radarr"));
  Object.assign(other, { id: 9, name: "The other one", removeCompletedDownloads: false });
  other.fields.find((box) => box.name === "port").value = 9999;
  world.setup.radarr.links.push(other);
  boxOf(world, "radarr").removeCompletedDownloads = false;
  await run();
  assert.equal(boxOf(world, "radarr").removeCompletedDownloads, true);
  assert.equal(world.setup.radarr.links.find((one) => one.id === 9).removeCompletedDownloads, false);
});

test("you had the old button: a day becomes five minutes, a month stays, and a slowed down upload gets its own speed back", async (t) => {
  for (const [time, after] of [[1440, 5], [10080, 5], [43200, 43200]]) {
    const { world, saved, run } = await setUp(t, { goSlow: false, before: 0 });
    Object.assign(world.network, { max_seeding_time_enabled: true, max_seeding_time: time, max_ratio_act: 0, up_limit: 100 * 1024 });
    await run();
    assert.equal(limitOf(world), after);
    assert.equal(world.network.up_limit, 0, "0 is no limit");
    assert.deepEqual(saved, [{ isSet: true }]);
  }
});

test("a show whose download was cleaned up already, deleted and added again: we still tell Sonarr to look", async (t) => {
  const sent = [];
  const hash = "abc123";
  let torrents = []; // Sonarr took it out
  const answers = {
    "/api/v3/series": [{ id: 7, tvdbId: 70, title: "Pioneer One", path: "/tv/Pioneer One", statistics: { sizeOnDisk: 1 } }],
    "/api/v3/history/series": [{ downloadId: hash.toUpperCase() }],
    "/api/v3/rootfolder": [{ path: "/tv" }],
    "/api/v3/config/mediamanagement": { recycleBin: "" },
    "/api/v3/episodefile": [],
  };
  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url, "http://x");
    if (pathname === "/api/v3/command") sent.push(pathname);
    const answer = pathname === "/api/v2/torrents/info" ? torrents : answers[pathname] ?? {};
    request.resume().on("end", () => response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(answer)));
  });
  t.after(() => { server.closeAllConnections(); server.close(); });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const address = `http://127.0.0.1:${server.address().port}`;
  const stack = { sonarr: { name: "Sonarr", type: "sonarr", address, key: "k" }, qbittorrent: { name: "qBittorrent", type: "qbittorrent", address, key: "k" } };
  await remove(stack, "show", 70);
  sent.length = 0; // that one was about the download that's gone
  await bringBack(stack);
  assert.equal(sent.length, 0, "it isn't back yet");
  torrents = [{ hash, progress: 1, content_path: "/downloads/x" }];
  await bringBack(stack);
  await bringBack(stack);
  assert.equal(sent.length, 1, "once is enough");
});
