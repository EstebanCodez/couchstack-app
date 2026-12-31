import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { startAll } from "../fakes/all.js";
import { makeBox } from "../fakes/box.js";
import { movie, put } from "../fakes/world.js";
import { until } from "../server/wait.js";

const namesIn = ({ answer }) => answer.cards.map((card) => card.name);

test("your downloads wait until you pick your VPN", async (t) => {
  const { ask, home, world } = await startAll(t);
  world.network.current_network_interface = "not-picked-yet"; // like in a new qBittorrent
  world.programs.proton = "missing"; // that one gets picked by itself
  put(world, movie(world, "Nosferatu"), { wanted: true, stage: "downloading", percent: 40 });
  const words = async () => (await ask("/api/status")).answer.asked[0].words;
  assert.match(await words(), /^Paused at 40%/);
  const card = (await ask("/api/checkup", {})).answer.find((one) => one.id === "vpn");
  assert.deepEqual([card.app, card.address], ["VPN", "vpn.html"]);
  assert.equal((await fetch(`${home}/${card.address}`)).status, 200);

  const { cards, light } = (await ask("/api/vpn")).answer;
  assert.deepEqual(cards, [{ name: "ProtonVPN", value: "vpn-card" }]);
  assert.equal(light.name, "VPN not picked yet");

  const { answer } = await ask("/api/vpn", { card: "vpn-card" });
  assert.deepEqual([answer.light.name, answer.picked], ["VPN on", "vpn-card"]);
  assert.match(await words(), /^Downloading, 40%/);
});

test("a qBittorrent you had already can use anything: then nothing waits, so the page may not say that it does", async (t) => {
  const { ask, world } = await startAll(t);
  world.network.current_network_interface = "";
  const { light, picked } = (await ask("/api/vpn")).answer;
  assert.deepEqual([light.name, light.paused, picked], ["VPN not set", undefined, ""]);
});

test("no VPN on this PC: that's up to you, so it can wait. Is there one, and nobody picked it? Then it can't", async (t) => {
  const { ask, world } = await startAll(t);
  world.network.current_network_interface = "";
  const look = async () => (await ask("/api/checkup", {})).answer.find((one) => one.id === "vpn");
  assert.equal((await look()).later, false);
  world.vpn = false;
  const card = await look();
  assert.deepEqual([card.later, card.wrong], [true, "Your downloads don't go through a VPN."]);
});

test("after a restart, qBittorrent was there before your VPN: within a minute it gets its card again, and looks again", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] }); // here we say when a minute is over
  const { ask, world } = await startAll(t);
  put(world, movie(world, "Nosferatu"), { wanted: true, stage: "downloading", percent: 40 });
  world.isDeaf = true;
  const comesIn = async () => /^Downloading, 40%/.test((await ask("/api/status")).answer.asked[0].words);
  assert.equal(await comesIn(), false);
  t.mock.timers.tick(60_000);
  assert.ok(await until(comesIn, 5));
  assert.equal(world.network.current_network_interface, "vpn-card");
});

test("a fixed address that isn't your VPN's: the light doesn't say that it's on, and your pick takes it away", async (t) => {
  const { ask, world } = await startAll(t);
  const fixed = { "": "on", "0.0.0.0": "on", "::": "on", "10.2.0.2": "on", "192.168.1.20": "off", "10.9.9.9": "off" };
  for (const [address, state] of Object.entries(fixed)) {
    world.network.current_interface_address = address;
    assert.equal((await ask("/api/vpn")).answer.light.state, state, address);
  }
  const { answer } = await ask("/api/vpn", { card: "vpn-card" });
  assert.deepEqual([answer.light.name, world.network.current_interface_address], ["VPN on", ""]);
});

test("your own line is never on the list, in any language, and neither is a VPN that's off", async (t) => {
  const { ask, world } = await startAll(t);
  const add = (name, value, ...addresses) => world.cards.push({ name, value, addresses });
  const home = {
    以太网: "ethernet_32770", // a cable, on a Chinese Windows
    "Беспроводная сеть": "wireless_32769", // Wi-Fi, on a Russian one
    Cellular: "iftype243_32768", // a SIM card
    "Broadband Connection": "ppp_32769", // your PC dials in by itself, without a router
    "vEthernet (WSL)": "ethernet_32771",
    "Teredo Tunneling Pseudo-Interface": "tunnel_32768", // Windows makes this one
    Tailscale: "iftype53_32768", // the same kind as a VPN, so only its name tells
    eth0: "eth0", // in a container
  };
  for (const [name, value] of Object.entries(home)) add(name, value, "192.168.1.22");
  add("VPN", "ethernet_32772", "10.9.0.2"); // an old one says that it's a cable, so here its name tells too
  add("Ethernet 2", "iftype53_32769", "10.9.0.3");
  add("Work VPN", "ppp_32768", "10.9.0.4"); // made with Windows itself
  add("Another VPN", "iftype53_32770", "fe80::7", "169.254.7.7"); // off, and Windows left its card there
  assert.deepEqual(namesIn(await ask("/api/vpn")), ["VPN", "Ethernet 2", "Work VPN", "ProtonVPN"]);
  for (const [name, value] of Object.entries(home)) {
    world.network.current_network_interface = value;
    assert.equal((await ask("/api/vpn")).answer.light.name, "VPN not set", name);
  }
  world.vpn = false;
  assert.deepEqual(namesIn(await ask("/api/vpn")), ["VPN", "Ethernet 2", "Work VPN"]);
});

test("you pick one that isn't on the list, or not anymore: it says so, and changes nothing", async (t) => {
  const { ask, world } = await startAll(t);
  world.network.current_network_interface = "not-picked-yet";
  const pick = async (card) => {
    const { number, answer } = await ask("/api/vpn", { card });
    assert.equal(number, 400, card);
    assert.match(answer.error, /That VPN is gone\./);
  };
  for (const card of [undefined, "", "wireless_32768", "not-picked-yet"]) await pick(card);
  world.vpn = false; // you turned it off while you were looking at the list
  await pick("vpn-card");
  assert.equal(world.network.current_network_interface, "not-picked-yet");
});

test("no qBittorrent yet, or one in a VPN box: then there's nothing to pick", async (t) => {
  const none = await startAll(t, { without: "qbittorrent" });
  const box = await startAll(t, { box: makeBox() });
  for (const send of [undefined, { card: "vpn-card" }]) {
    const answers = [await none.ask("/api/vpn", send), await box.ask("/api/vpn", send)];
    assert.deepEqual(answers.map((one) => one.number), [400, 400]);
    assert.match(answers[0].answer.error, /qBittorrent isn't connected yet/);
    assert.match(answers[1].answer.error, /Your VPN box already does this/);
  }
});

test("Proton VPN is here, but not on: one click opens it. Isn't it here? Then it says where to look", async (t) => {
  const { ask, world } = await startAll(t);
  const open = () => ask("/api/proton", {});
  world.vpn = false;
  assert.equal((await open()).number, 200);
  assert.ok(await until(async () => world.vpn, 5));
  world.programs.proton = "missing";
  const { number, answer } = await open();
  assert.notEqual(number, 200);
  assert.match(answer.error ?? answer.problem ?? JSON.stringify(answer), /Couldn't open Proton VPN/);
});

test("Proton VPN comes on: qBittorrent gets its card and its port, and you did nothing", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const { world } = await startAll(t);
  Object.assign(world.network, { current_network_interface: "not-picked-yet", listen_port: 6881, upnp: true });
  world.proton.port = 36652;
  t.mock.timers.tick(60_000);
  assert.ok(await until(async () => world.network.listen_port === 36652, 5));
  assert.deepEqual([world.network.current_network_interface, world.network.upnp], ["vpn-card", false]);
  world.proton.port = 41999; // you connected again
  t.mock.timers.tick(60_000);
  assert.ok(await until(async () => world.network.listen_port === 41999, 5));
});

test("you picked another VPN, and qBittorrent has to look for it again: Proton never takes its place", async (t) => {
  const { ask, world } = await startAll(t);
  world.cards.push({ name: "Another VPN", value: "another", addresses: ["10.9.0.2"] });
  await ask("/api/vpn", { card: "another" });
  world.network.current_network_interface = "looking-again"; // halfway, and right then the page asks. Or your PC turns off
  assert.equal((await ask("/api/vpn")).answer.next, undefined);
  await ask("/api/vpn", { card: "vpn-card" });
  world.network.current_network_interface = "looking-again"; // was it Proton? Then it gets that one back
  assert.equal((await ask("/api/vpn")).answer.next, "vpn-card");
});

test("your own steps only talk about Proton VPN when that's the one you need", async (t) => {
  const { world, ask } = await startAll(t);
  const card = async () => (await ask("/api/checkup", {})).answer.find((one) => one.id === "vpn").proton;
  world.vpn = false;
  world.network.current_network_interface = "not-picked-yet";
  assert.equal(await card(), "here"); // it picks itself, once it's on
  world.network.current_network_interface = "mullvad-card";
  assert.equal(await card(), undefined); // you picked another one, and that one is off
  Object.assign(world, { vpn: true }).network.current_network_interface = "";
  assert.equal(await card(), undefined); // it's on, and this qBittorrent waits for your click
});

test("no port in Proton VPN: that's fine, and qBittorrent keeps the one it has", async (t) => {
  const { ask, world } = await startAll(t);
  world.proton = { port: null, killSwitch: false };
  const { answer } = await ask("/api/vpn");
  assert.deepEqual([answer.light.state, answer.more], ["on", { port: null, killSwitch: false, isSame: false }]);
  assert.equal(world.network.listen_port, 41202);
});

test("Proton goes on with another protocol, so its card has another name: qBittorrent follows. With another VPN it never does", async (t) => {
  const { ask, world } = await startAll(t);
  world.network.current_network_interface = "not-picked-yet";
  await ask("/api/vpn", { card: "vpn-card" });
  world.vpn = false;
  world.cards.push({ name: "ProTUN", value: "other-card", addresses: ["10.2.0.9"] });
  assert.equal((await ask("/api/vpn")).answer.next, "other-card");
  Object.assign(world, { tiedName: "Another VPN" });
  assert.equal((await ask("/api/vpn")).answer.next, undefined);
});

test("another VPN than Proton, or a qBittorrent that isn't tied to one: its port stays yours", async (t) => {
  const { ask, world } = await startAll(t);
  world.proton.port = 36652;
  world.cards.push({ name: "Another VPN", value: "another", addresses: ["10.9.0.2"] });
  for (const card of ["another", ""]) {
    world.network.current_network_interface = card;
    assert.equal((await ask("/api/vpn")).answer.more, undefined);
    assert.equal(world.network.listen_port, 41202);
  }
});

test("what Proton VPN writes down: only a port that's still good counts", async (t) => {
  const { findKillSwitch, findPort, readProton } = await import("../server/proton.js");
  const now = Date.parse("2026-12-30T10:00:00.000Z");
  const line = (status, pair, ago = 5) => `${new Date(now - ago * 1000).toISOString()} | INFO  | PROCESS.COMM | Received PortForwarding Status '${status}' triggered at '12/30/2026 9:00:00 AM', Port pair ${pair}, expiring in 02:00:00 at 12/30/2026 11:00:00 AM | {"Caller":"x"}`;
  const good = line("SleepingUntilRefresh", "36652->36652");
  const wanted = [
    [good, 36652], [`${good}\r\nsomething else\r\n`, 36652], [`\uFEFF${good}`, 36652],
    [`${line("SleepingUntilRefresh", "50000->50000", 30)}\n${good}`, 36652], // the last one counts
    [line("SleepingUntilRefresh", "36652->36652", 120), null], // you switched it off, or Proton is closed
    [line("DestroyPortMappingCommunication", "36652->36652"), null], // it gives it back
    [line("SleepingUntilRefresh", "36652->40000"), null], [line("SleepingUntilRefresh", "0->0"), null], [line("SleepingUntilRefresh", "99999->99999"), null], ["", null],
  ];
  for (const [log, port] of wanted) assert.equal(findPort(log, now), port, log);
  for (const [text, answer] of [['{"IsKillSwitchEnabled":"true"}', true], ['{ "IsKillSwitchEnabled": false }', false], ["{}", null], ["", null]]) assert.equal(findKillSwitch(text), answer);

  const folder = await mkdtemp(path.join(tmpdir(), "proton-"));
  t.after(() => rm(folder, { recursive: true }));
  assert.deepEqual(await readProton(folder), { port: null, killSwitch: null }); // never used it
  await mkdir(path.join(folder, "Logs"));
  await writeFile(path.join(folder, "Logs", "client-logs.1.txt"), good.replace(/^\S+/, new Date().toISOString())); // the new log is still empty
  assert.equal((await readProton(folder)).port, 36652);
});
