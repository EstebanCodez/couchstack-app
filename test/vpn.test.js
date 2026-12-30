import test from "node:test";
import assert from "node:assert/strict";
import { startAll } from "../fakes/all.js";
import { makeBox } from "../fakes/box.js";
import { movie, put } from "../fakes/world.js";
import { until } from "../server/wait.js";

const namesIn = ({ answer }) => answer.cards.map((card) => card.name);

test("your downloads wait until you pick your VPN", async (t) => {
  const { ask, home, world } = await startAll(t);
  world.network.current_network_interface = "not-picked-yet"; // like in a new qBittorrent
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
