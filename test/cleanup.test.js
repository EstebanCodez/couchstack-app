// Seeding can stop after 5 minutes. Then the download has to go, and the movie has to stay.
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { startAll } from "../fakes/all.js";
import { connectAll } from "../fakes/settings.js";
import { movie, put, show } from "../fakes/world.js";
import { bringBack, remove } from "../server/library.js";

const boxOf = (world, app) => world.setup[app].links.find((one) => one.implementation === "QBittorrent");

async function setUp(t) {
  const { ask, world } = await startAll(t);
  connectAll(world);
  put(world, movie(world, "Nosferatu"), { wanted: true, stage: "here" });
  put(world, show(world, "Pioneer One"), { wanted: true, seasons: [1], stage: "here" });
  return { ask, world };
}

test("five minutes: seeding stops, the downloads go, and your library keeps everything", async (t) => {
  const { ask, world } = await setUp(t);
  world.others = [{ hash: "abc", name: "Something of mine", state: "uploading", upspeed: 0, uploaded: 0 }];
  assert.equal((await ask("/api/seeding")).answer.list.length, 3);
  const { answer } = await ask("/api/seeding", { stop: "soon" });
  assert.equal(answer.stop, "soon");
  assert.deepEqual([world.network.max_seeding_time_enabled, world.network.max_seeding_time], [true, 5]);
  assert.equal(world.network.max_ratio_act, 0, "qBittorrent only stops. It doesn't know if your movie is safe");
  assert.deepEqual(answer.list.map((one) => one.title), ["Something of mine"], "Radarr and Sonarr leave your own downloads alone");
  assert.equal((await ask("/api/library")).answer.items.length, 2);
});

test("somebody switched the cleaning up off: picking a limit switches it on again, and nothing else changes", async (t) => {
  const { ask, world } = await setUp(t);
  for (const app of ["radarr", "sonarr"]) boxOf(world, app).removeCompletedDownloads = false;
  const before = structuredClone(boxOf(world, "radarr"));
  await ask("/api/seeding", { stop: "never" });
  assert.equal(boxOf(world, "radarr").removeCompletedDownloads, false, "never means that nothing stops, so there's nothing to clean up");
  await ask("/api/seeding", { stop: "week" });
  assert.deepEqual(boxOf(world, "radarr"), { ...before, removeCompletedDownloads: true });
  assert.equal(boxOf(world, "sonarr").removeCompletedDownloads, true);
});

test("Sonarr or qBittorrent is closed: it says so, and nothing changed anywhere", async (t) => {
  const { ask, world } = await setUp(t);
  boxOf(world, "radarr").removeCompletedDownloads = false;
  for (const [app, name] of [["sonarr", "Sonarr"], ["qbittorrent", "qBittorrent"]]) {
    world.moods[app] = "closed";
    assert.match((await ask("/api/seeding", { stop: "soon" })).answer.error, new RegExp(`^${name} doesn't answer`));
    delete world.moods[app];
    assert.equal(boxOf(world, "radarr").removeCompletedDownloads, false);
  }
  assert.equal((await ask("/api/seeding")).answer.stop, "never");
});

test("a second qBittorrent, for something else: that one keeps its own rules", async (t) => {
  const { ask, world } = await setUp(t);
  const other = structuredClone(boxOf(world, "radarr"));
  Object.assign(other, { id: 9, name: "The other one", removeCompletedDownloads: false });
  other.fields.find((box) => box.name === "port").value = 9999;
  world.setup.radarr.links.push(other);
  boxOf(world, "radarr").removeCompletedDownloads = false;
  await ask("/api/seeding", { stop: "soon" });
  assert.equal(boxOf(world, "radarr").removeCompletedDownloads, true);
  assert.equal(world.setup.radarr.links.find((one) => one.id === 9).removeCompletedDownloads, false);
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
  await bringBack(stack);
  assert.equal(sent.length, 0, "it isn't back yet");
  torrents = [{ hash, progress: 1, content_path: "/downloads/x" }];
  await bringBack(stack);
  await bringBack(stack);
  assert.equal(sent.length, 1, "once is enough");
});
