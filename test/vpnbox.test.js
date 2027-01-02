import test from "node:test";
import assert from "node:assert/strict";
import { startAll, startFakes } from "../fakes/all.js";
import { makeBox, pretendEngine } from "../fakes/box.js";
import { movie, makeWorld, put } from "../fakes/world.js";
import { lookOnce, vpnLight, watchBox } from "../server/vpnbox.js";
import { clean } from "../stack/clean.js";

const good = {
  here: "203.0.113.7",
  inside: "198.51.100.42",
  settings: { listen_port: 41202, current_network_interface: "tun0" },
  port: 41202,
};

test("green when everything is right", () => {
  assert.equal(vpnLight(good).state, "on");
  assert.equal(vpnLight({ ...good, port: 0 }).state, "on"); // a VPN without a port of its own
});

test("take away one thing at a time, and it's never green", () => {
  const broken = {
    "home address unknown": { ...good, here: null },
    "nothing gets out": { ...good, inside: null },
    "the world sees home": { ...good, inside: good.here },
    "the page that says your address is down": { ...good, inside: "<title>502 Bad Gateway</title>" },
    "qBittorrent doesn't answer": { ...good, settings: null },
    "Gluetun doesn't say which port it has": { ...good, port: null },
    "wrong port": { ...good, settings: { ...good.settings, listen_port: 1 } },
    "parked on a dead end": { ...good, settings: { ...good.settings, current_network_interface: "lo" } },
    "no answers at all": {},
  };
  for (const [what, checks] of Object.entries(broken)) assert.notEqual(vpnLight(checks).state, "on", what);
});

test("that page is down for everybody: it can't tell, and it doesn't scare you", () => {
  assert.equal(vpnLight({ ...good, here: "Try again later", inside: "Try again later" }).state, "unknown");
  assert.equal(vpnLight({ ...good, here: null, inside: null }).state, "unknown");
});

async function startBox(t) {
  const world = Object.assign(makeWorld(), { box: makeBox() });
  world.network.current_network_interface = "tun0";
  const { servers, apps } = await startFakes(world, { anyPort: true });
  t.after(() => servers.forEach((server) => server.close()));
  const stack = Object.fromEntries(apps.map((app) => [app.type, { ...app, key: "pretend-key" }]));
  return { world, stack, look: () => lookOnce(stack, pretendEngine(world)) };
}

test("Gluetun restarted alone: qBittorrent gets restarted too, once", async (t) => {
  const { world, look } = await startBox(t);
  world.box.started.gluetun = new Date();
  assert.equal((await look()).repaired, true);
  assert.equal((await look()).light.state, "on");
  assert.deepEqual(world.box.restarted, ["qbittorrent"]);
});

test("it has another key: the light says so, because that never repairs itself", async (t) => {
  const { world, look } = await startBox(t);
  for (const [name, words] of [["qbittorrent", /^qBittorrent doesn't accept the saved key/], ["gluetun", /^Gluetun doesn't accept the saved key/]]) {
    world.moods = { [name]: "newkey" };
    const { light } = await look();
    assert.equal(light.state, "unknown", name);
    assert.match(light.note.words, words);
  }
  world.box.inside = world.box.here; // and the worst one still goes first
  assert.equal((await look()).light.note.title, "Your downloads don't go through the VPN");
  world.moods = { qbittorrent: "closed" };
  assert.equal((await look()).light.note.title, "Your downloads don't go through the VPN");
  world.box.inside = "198.51.100.42";
  assert.equal((await look()).light.note.title, "The download box isn't answering");
});

test("you stopped one yourself: then it stays off, and the light says so", async (t) => {
  const { world, look } = await startBox(t);
  world.box.started.gluetun = new Date();
  for (const name of ["gluetun", "qbittorrent"]) {
    world.box.stopped = [name];
    assert.equal((await look()).light.note.title, `${name} is stopped`);
  }
  assert.deepEqual(world.box.restarted, []);
});

test("still parked: it gets its port and its network card back", async (t) => {
  const { world, look } = await startBox(t);
  world.network = { listen_port: 0, current_network_interface: "lo" };
  assert.equal((await look()).repaired, true);
  assert.deepEqual(world.network, { listen_port: 41202, current_network_interface: "tun0" });
  assert.equal((await look()).light.state, "on");
});

test("VPN off: leave it parked, because that's where it belongs", async (t) => {
  const { world, look } = await startBox(t);
  world.box.inside = null;
  world.network = { listen_port: 0, current_network_interface: "lo" };
  const { light, repaired } = await look();
  assert.equal(repaired, undefined);
  assert.equal(light.note.title, "Downloads are paused");
  assert.equal(world.network.current_network_interface, "lo");
});

test("Docker is closed: a sentence, no crash", async (t) => {
  const { world } = await startBox(t);
  const engine = { ...pretendEngine(world), startedAt: async () => { throw new Error("no docker"); } };
  const { light } = await lookOnce({}, engine);
  assert.equal(light.note.title, "The download box isn't running");
});

test("something hangs up halfway: no crash, and the light says it can't tell", async (t) => {
  const { world, stack } = await startBox(t);
  const engine = { ...pretendEngine(world), addressInside: async () => { throw new Error("hung up"); } };
  const { light } = watchBox(stack, engine);
  await new Promise((done) => setTimeout(done, 200));
  assert.equal(light().state, "unknown");
});

test("on the page: six lights, one note, and the movie says it's paused", async (t) => {
  const { ask, world } = await startAll(t, { box: { ...makeBox(), inside: null } });
  put(world, movie(world, "Nosferatu"), { wanted: true, stage: "downloading", percent: 40 });
  await new Promise((done) => setTimeout(done, 200)); // it looks for the first time right after it starts
  const { answer } = await ask("/api/status");
  assert.deepEqual(answer.lights.map((light) => light.name), ["Radarr", "Sonarr", "Prowlarr", "qBittorrent", "Jellyfin", "VPN off"]);
  assert.equal(answer.notes.length, 1);
  assert.equal(answer.asked[0].words, "Paused at 40%. Waiting for your VPN.");
});

test("the box doesn't answer: red right away, not after the next look", async (t) => {
  const { ask, world } = await startAll(t, { box: makeBox() });
  world.moods.qbittorrent = "closed";
  const { answer } = await ask("/api/status");
  assert.equal(answer.lights.at(-1).state, "off");
  assert.deepEqual(answer.notes.map((note) => note.title), ["The download box isn't answering"]);
});

test("Docker is closed: the page says to open it. This one doesn't repair itself", async (t) => {
  const { ask, world } = await startAll(t, { box: { ...makeBox(), noDocker: true } });
  world.moods.qbittorrent = "closed";
  await new Promise((done) => setTimeout(done, 200));
  const { answer } = await ask("/api/status");
  assert.deepEqual(answer.notes.map((note) => note.title), ["The download box isn't running"]);
});

test("a VPN file comes out clean", async () => {
  const file = [
    "[Interface]",
    "PrivateKey = FAKE_KEY_THAT_ENDS_WITH_IS=",
    "Address = 10.2.0.2/32, 2a07:b944::2:2/128",
    "PostUp = echo hello",
    "",
    "[Peer]",
    "AllowedIPs = 0.0.0.0/0, ::/0",
    "Endpoint = vpn-example.invalid:51820",
  ].join("\r\n");
  assert.equal(await clean(file, async () => "198.51.100.42"), [
    "[Interface]",
    "PrivateKey = FAKE_KEY_THAT_ENDS_WITH_IS=",
    "Address = 10.2.0.2/32",
    "",
    "[Peer]",
    "AllowedIPs = 0.0.0.0/0, ::/0",
    "Endpoint = 198.51.100.42:51820",
  ].join("\n"));
});
