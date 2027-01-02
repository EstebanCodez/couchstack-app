import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { startAll } from "../fakes/all.js";
import { makeBox } from "../fakes/box.js";
import { movie, put } from "../fakes/world.js";
import { lookAgain } from "../server/qbittorrent.js";
import { until } from "../server/wait.js";

const namesIn = ({ answer }) => answer.cards.map((card) => card.name);

// Puts a movie on its way, and gives back how qBittorrent knows it.
async function one(world, title) {
  put(world, movie(world, title), { wanted: true, stage: "downloading", percent: 40 });
  const list = await fetch(`${world.addresses.qbittorrent}/api/v2/torrents/info`, { headers: { Authorization: "Bearer pretend-key" } });
  return (await list.json())[0];
}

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
  const { ask, pc, world } = await startAll(t);
  world.cards.push({ name: "Ethernet", value: "eth-card", addresses: ["192.168.1.22"] });
  world.network.current_network_interface = "";
  const { light, picked } = (await ask("/api/vpn")).answer;
  assert.deepEqual([light.name, light.paused, picked], ["VPN not set", undefined, ""]);

  // Stuck or not, we don't help it on its way without a VPN.
  const qbittorrent = { type: "qbittorrent", name: "qBittorrent", address: world.addresses.qbittorrent, key: "pretend-key" };
  for (const card of ["", "eth-card"]) {
    Object.assign(world.network, { current_network_interface: card });
    Object.assign(world, { isDeaf: "alone", asked: undefined });
    for (let i = 0; i < 12; i++) await lookAgain({ qbittorrent, pc });
    assert.deepEqual([world.isDeaf, world.asked, world.network.dht], ["alone", undefined, true], card);
  }

  // You pick your VPN. Everybody it was talking to is still on your own line then, so it hangs up. What you stopped stays that way.
  const { hash } = await one(world, "Nosferatu");
  world.others = [{ hash: "aa", name: "Mine", state: "forcedUP" }, { hash: "bb", name: "Old", state: "stoppedUP" }, { hash: "cc", name: "Broken", state: "missingFiles" }];
  assert.equal((await ask("/api/vpn", { card: "vpn-card" })).answer.light.name, "VPN on");
  assert.deepEqual([world.letGo.sort(), world.stopped, world.forced], [[hash, "aa"].sort(), [], ["aa"]]);
  await ask("/api/vpn", { card: "vpn-card" }); // it was on already, so there's nobody to hang up on
  assert.equal(world.letGo.length, 2);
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

test("you pick your VPN, and qBittorrent doesn't answer one of the questions: it still hangs up on everybody, and starts again", async (t) => {
  for (const question of ["GET /api/v2/app/preferences", "GET /api/v2/torrents/info", "POST /api/v2/torrents/stop", "POST /api/v2/torrents/start", "POST /api/v2/torrents/setForceStart"]) {
    await t.test(question, async (t) => {
      t.mock.timers.enable({ apis: ["setInterval"] });
      const { ask, world } = await startAll(t);
      world.network.current_network_interface = "";
      const { hash } = await one(world, "Nosferatu");
      world.others = [{ hash: "aa", name: "Mine", state: "forcedUP" }, { hash: "bb", name: "Old", state: "stoppedUP" }];
      await ask("/api/vpn");
      world.hiccup = question;
      await ask("/api/vpn", { card: "vpn-card" }); // it can say that something went wrong
      t.mock.timers.tick(60_000); // and a minute later it's fine
      await wait(300);
      assert.equal((await ask("/api/vpn")).answer.light.name, "VPN on");
      assert.deepEqual([[...new Set(world.letGo)].sort(), world.stopped, world.forced], [[hash, "aa"].sort(), [], ["aa"]]);
    });
  }
});

test("that pick went wrong halfway, and a new download started on your own line since then: the next pick hangs up on that one too", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] }); // the look every minute stays out of this
  const { ask, world } = await startAll(t);
  world.network.current_network_interface = "";
  world.others = [{ hash: "aa", name: "Mine", state: "downloading" }];
  world.hiccup = "POST /api/v2/torrents/start";
  await ask("/api/vpn", { card: "vpn-card" });
  world.network.current_network_interface = ""; // you undo it by hand
  world.others.push({ hash: "bb", name: "New", state: "downloading" });
  world.letGo = [];
  await ask("/api/vpn", { card: "vpn-card" });
  assert.deepEqual([[...new Set(world.letGo)].sort(), world.stopped], [["aa", "bb"], []]);
});

test("that pick went wrong halfway, and then your VPN stops: a minute later it still hangs up", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const { ask, world } = await startAll(t);
  world.network.current_network_interface = "";
  world.others = [{ hash: "aa", name: "Mine", state: "downloading" }];
  world.hiccup = "POST /api/v2/torrents/stop";
  await ask("/api/vpn", { card: "vpn-card" });
  Object.assign(world, { letGo: [], vpn: false });
  t.mock.timers.tick(60_000);
  await wait(300);
  assert.deepEqual([world.letGo, world.stopped], [["aa"], []]);
});

test("you pick your VPN in qBittorrent itself: whoever it was talking to on your own line, it hangs up on", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const { world } = await startAll(t);
  world.network.current_network_interface = "";
  world.others = [{ hash: "aa", name: "Mine", state: "downloading" }, { hash: "bb", name: "Old", state: "stoppedDL" }];
  const aMinute = async () => {
    t.mock.timers.tick(60_000);
    await wait(300);
    return world.letGo;
  };
  assert.equal(await aMinute(), undefined); // without a VPN, that's up to you
  world.network.current_network_interface = "vpn-card";
  assert.deepEqual(await aMinute(), ["aa"]);
  assert.deepEqual(await aMinute(), ["aa"]); // once is enough
});

test("qBittorrent is stuck, because your VPN came on after it, or stopped for a moment: it gets woken up", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] }); // here we say when a minute is over
  const { ask, world } = await startAll(t);
  put(world, movie(world, "Nosferatu"), { wanted: true, stage: "downloading", percent: 40 });
  const comesIn = async () => /^Downloading, 40%\. About/.test((await ask("/api/status")).answer.asked[0].words);
  // No door at all: it helps right away. A door, and nobody it knows: that can be a new start, so it gets a minute for it.
  // And once more, with a qBittorrent that stops halfway. Then the next minute finishes it.
  for (const [isDeaf, minutes, trips] of [[true, 1], ["alone", 2], ["alone", 3, true]]) {
    Object.assign(world, { isDeaf, trips, asked: undefined });
    for (let minute = 1; minute <= minutes; minute++) {
      assert.equal(await comesIn(), false, `${isDeaf}, before look ${minute}`);
      t.mock.timers.tick(60_000);
      await wait(300);
    }
    assert.ok(await until(comesIn, 5), String(isDeaf));
    assert.deepEqual([world.network.current_network_interface, world.network.dht, world.asked], ["vpn-card", true, "all"]);
    t.mock.timers.tick(60_000); // a minute where all is well
    await wait(300);
  }

  // One in a VPN box gets another port too, and then it's the same. Its card stays as it is.
  const qbittorrent = { type: "qbittorrent", name: "qBittorrent", address: world.addresses.qbittorrent, key: "pretend-key" };
  const inBox = { qbittorrent, box: { light: () => ({ name: "VPN on", state: "on" }) } };
  Object.assign(world, { isDeaf: "alone", asked: undefined });
  Object.assign(world.network, { current_network_interface: "tun0" });
  await lookAgain(inBox);
  assert.equal(world.asked, undefined);
  await lookAgain(inBox);
  assert.deepEqual([world.isDeaf, world.asked, world.network.current_network_interface], [false, "all", "tun0"]);
});

test("a fixed address that isn't your VPN's: the light doesn't say that it's on, and your pick takes it away", async (t) => {
  const { ask, world } = await startAll(t);
  const fixed = { "": "on", "10.2.0.2": "on", "0.0.0.0": "off", "::": "off", "192.168.1.20": "off", "10.9.9.9": "off" };
  for (const [address, state] of Object.entries(fixed)) {
    world.network.current_interface_address = address;
    assert.equal((await ask("/api/vpn")).answer.light.state, state, address);
  }
  const { answer } = await ask("/api/vpn", { card: "vpn-card" });
  assert.deepEqual([answer.light.name, world.network.current_interface_address], ["VPN on", ""]);

  // And when your VPN is off: its own address is gone too, so that one is fine. "All of them" still isn't.
  world.vpn = false;
  for (const [address, name] of Object.entries({ "10.2.0.2": "VPN off", "0.0.0.0": "VPN not set" })) {
    world.network.current_interface_address = address;
    assert.equal((await ask("/api/vpn")).answer.light.name, name, address);
  }
});

test("Proton's old number belongs to another VPN now: that isn't Proton, so the light isn't on, and it goes back to Proton by itself", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const { ask, world } = await startAll(t);
  const look = async () => (await ask("/api/vpn")).answer;
  assert.equal((await look()).light.name, "VPN on");
  world.tiedName = "ProtonVPN";
  world.vpn = false;
  world.cards.push({ name: "OtherVPN", value: "vpn-card", addresses: ["10.9.0.2"] }, { name: "Wi-Fi VPN", value: "wireless_32770", addresses: ["192.168.1.20"] });
  const { light, cards, isWaiting, next } = await look();
  assert.deepEqual([light.name, Boolean(light.paused), light.note.title], ["VPN not set", false, "qBittorrent uses OtherVPN, and not Proton VPN"]);
  assert.deepEqual([cards.map(({ name }) => name), isWaiting, next], [["OtherVPN"], true, undefined]); // and your own Wi-Fi is never a VPN

  // You do want that one? Then it gets its own name, and it's fine.
  assert.equal((await ask("/api/vpn", { card: "vpn-card" })).answer.light.name, "VPN on");
  assert.equal(world.tiedName, "OtherVPN");

  // Proton is back, under another number.
  world.tiedName = "ProtonVPN";
  world.cards.push({ name: "ProtonVPN", value: "iftype53_9", addresses: ["10.2.0.2"] });
  assert.equal((await look()).next, "iftype53_9");
  t.mock.timers.tick(60_000);
  await wait(300);
  assert.deepEqual([(await look()).light.name, world.network.current_network_interface], ["VPN on", "iftype53_9"]);
});

test("it still has to hang up on everybody, and that goes wrong: then the page doesn't say that all is well", async (t) => {
  const { ask, world } = await startAll(t);
  world.network.current_network_interface = "";
  const { hash } = await one(world, "Nosferatu");
  world.trips = "POST /api/v2/torrents/stop";
  assert.equal((await ask("/api/vpn", { card: "vpn-card" })).number, 502);
  assert.equal((await ask("/api/vpn")).number, 502);
  delete world.trips;
  assert.equal((await ask("/api/vpn")).answer.light.name, "VPN on");
  assert.deepEqual([world.letGo.includes(hash), world.stopped], [true, []]);
});

test("your VPN is off, and there's a fixed address of your own line: that one still goes out, so it doesn't say paused", async (t) => {
  const { ask, world } = await startAll(t);
  world.cards.push({ name: "Ethernet", value: "ethernet_1", addresses: ["192.168.1.20"] });
  world.vpn = false;
  const look = async (address) => {
    world.network.current_interface_address = address;
    const { light } = (await ask("/api/vpn")).answer;
    return [light.name, Boolean(light.paused)];
  };
  assert.deepEqual(await look("192.168.1.20"), ["VPN not set", false]);
  assert.deepEqual(await look("10.9.9.9"), ["VPN off", true]); // an old one that nobody has anymore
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
    br0: "br0", // in a box with disks, like a NAS
    "Something new": "iftype999_1", // nobody knows what it is, so it isn't your VPN
    NetBird: "iftype53_32773", // this one and the next only connect your own computers
    "Radmin VPN": "ethernet_32774",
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
  const { ask, world } = await startAll(t);
  Object.assign(world.network, { current_network_interface: "not-picked-yet", listen_port: 6881, upnp: true });
  world.proton.port = 36652;
  t.mock.timers.tick(60_000);
  assert.ok(await until(async () => world.network.listen_port === 36652, 5));
  assert.deepEqual([world.network.current_network_interface, world.network.upnp], ["vpn-card", false]);
  world.proton.port = 41999; // you connected again
  t.mock.timers.tick(60_000);
  assert.ok(await until(async () => world.network.listen_port === 41999, 5));
  world.proton.port = 42000; // and once more, while you have the VPN page open
  await ask("/api/vpn");
  assert.deepEqual([world.network.listen_port, world.isDeaf], [42000, false], "another port is a new door, so it has to find the others again");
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

test("another VPN is on, and you have Proton VPN too: your own steps don't send you to Proton VPN", async (t) => {
  const { world, ask } = await startAll(t);
  const card = async () => (await ask("/api/checkup", {})).answer.find((one) => one.id === "vpn");
  world.vpn = false;
  world.network.current_network_interface = "not-picked-yet";
  world.cards.push({ name: "Mullvad", value: "mullvad-card", addresses: ["10.9.0.2"] });
  const { proton, wrong, why, address } = await card();
  assert.deepEqual([proton, wrong, address], [undefined, "Waiting for your VPN.", "vpn.html"]);
  assert.match(why, /VPN page shows what to do/);
  world.programs.proton = "missing"; // you don't have it at all
  assert.equal((await card()).proton, undefined);
  world.cards.pop(); // and now that one is off
  world.programs.proton = "new";
  assert.equal((await card()).proton, "here");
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
  const { port, killSwitch } = await readProton(folder);
  assert.deepEqual([port, killSwitch], [null, null]); // never used it
  await mkdir(path.join(folder, "Logs"));
  await writeFile(path.join(folder, "Logs", "client-logs.1.txt"), good.replace(/^\S+/, new Date().toISOString())); // the new log is still empty
  assert.equal((await readProton(folder)).port, 36652);
});

test("does Proton VPN come back after a restart? That's two switches, in two files", async (t) => {
  const { readProton } = await import("../server/proton.js");
  const folder = await mkdtemp(path.join(tmpdir(), "proton-"));
  t.after(() => rm(folder, { recursive: true }));
  const write = (name, text) => writeFile(path.join(folder, "Storage", name), text);
  const look = async () => (await readProton(folder)).comesBack;
  assert.equal(await look(), true); // nothing written down? Then both are on, because that's how it starts out
  await mkdir(path.join(folder, "Storage"));
  await write("GlobalSettings.json", '{ "IsAutoLaunchEnabled": "false" }');
  assert.equal(await look(), false);
  await write("GlobalSettings.json", '{ "IsAutoLaunchEnabled": "true", "IsKillSwitchEnabled": "false" }');
  assert.equal(await look(), true);
  await write("UserSettings.old.json", '{ "IsAutoConnectEnabled": "false" }');
  assert.equal(await look(), false);
  await utimes(path.join(folder, "Storage", "UserSettings.old.json"), 1000, 1000);
  await write("UserSettings.new.json", '{ "IsAutoConnectEnabled": true }'); // somebody else uses it now
  assert.equal(await look(), true);
});

test("a Proton server that isn't for P2P: your VPN is on, nothing gets paused, and three pages say what to do", async (t) => {
  const { ask, world } = await startAll(t);
  put(world, movie(world, "Nosferatu"), { wanted: true, stage: "downloading", percent: 40 });
  const look = async () => {
    const [{ lights, notes, asked }, { light, more }, cards] = await Promise.all(["/api/status", "/api/vpn", "/api/checkup"].map(async (address) => (await ask(address, address === "/api/checkup" ? {} : undefined)).answer));
    const { status, wrong, todo } = cards.find((one) => one.id === "vpn");
    assert.deepEqual([lights.at(-1), light.state, light.paused], [{ name: "VPN on", state: "on" }, "on", undefined]);
    assert.match(asked[0].words, /^Downloading, 40%/);
    return { p2p: more.p2p, notes: notes.map((one) => one.title), status, wrong, todo };
  };
  const good = { p2p: true, notes: [], status: "ok", wrong: undefined, todo: undefined };
  assert.deepEqual(await look(), good);
  Object.assign(world.proton, { p2p: false, port: null });
  assert.deepEqual(await look(), {
    p2p: false, notes: ["Your VPN server can block downloads"], status: "problem", wrong: "Your VPN server can block downloads.", todo: "Switch to a P2P server",
  });
  world.proton.p2p = null; // we can't tell. Then nobody says anything
  assert.deepEqual(await look(), { ...good, p2p: null });
});

test("another VPN than Proton: its servers are none of our business", async (t) => {
  const { ask, world } = await startAll(t);
  Object.assign(world.proton, { p2p: false, port: null });
  world.cards.push({ name: "Another VPN", value: "another", addresses: ["10.9.0.2"] });
  await ask("/api/vpn", { card: "another" });
  assert.deepEqual((await ask("/api/status")).answer.notes, []);
  assert.equal((await ask("/api/checkup", {})).answer.find((one) => one.id === "vpn").status, "ok");
});

const logLine = (words) => `2026-12-31T10:00:00.000Z | INFO  | CONN.CONNECT:TRIGGER | [CONNECTION_PROCESS] ${words} | {"Caller":"x"}`;
const connectedTo = (name) => logLine(`Status updated to Connected. Connected to server ${name}`);

test("which server you're on: only the last line in Proton's log counts", async () => {
  const { findServer } = await import("../server/p2p.js");
  const wanted = [
    [connectedTo("US-NY#12"), "US-NY#12"],
    [`${connectedTo("US-NY#12")}\r\nsomething else\r\n${connectedTo("CH-US#1-TOR")}\r\nmore\r\n`, "CH-US#1-TOR"],
    [`${connectedTo("US-NY#12")}\n${logLine("Connection attempt to: NL [P2P]. Triggered by Map.")}`, "US-NY#12"], // that's what you want, and not what you have
    [`${connectedTo("US-NY#12")}\n${logLine("Status updated to Connecting.")}`, ""],
    [`${connectedTo("US-NY#12")}\n${logLine("Status updated to Disconnected.")}`, ""],
    [logLine("Status updated to Connected (Guest hole). Connected to server "), ""],
    ["", undefined], ["something else", undefined], // the log starts over when it's full
  ];
  for (const [log, name] of wanted) assert.equal(findServer(log), name, log);
});

// Three made-up servers, written down by the same library as Proton VPN's: US-NY#1 does P2P and streaming, NL#2 only streaming, and
// US-FREE#3 nothing at all.
const madeUp = Buffer.from("CgJYWBACGu8BCg43eDRBQUFBQUFBQT09PRIHVVMtTlkjMRoJU29tZXdoZXJlIgAqAlVTMgJVUzoAQhJub2RlLTEuZXhhbXBsZS5uZXRJzczMzMwMREBRzczMzMyMUsBgAWgCcAx4AYUBAADAP4oBOwoCcDESCTE5Mi4wLjIuNxoAIg14LmV4YW1wbGUubmV0KgExMAE6BWEga2V5QgthIHNpZ25hdHVyZUgAkAEAmAEBoAEBqgEAsgEUCAERmpmZmZmZuT8ZAAAAAAAA8D+6ARIJAAAAAAAAREARAAAAAACAUsDCARIJAAAAAAAAREARAAAAAACAUsAa7AEKDjNqMEFBQUFBQUFBPT09EgROTCMyGglTb21ld2hlcmUiACoCVVMyAlVTOgBCEm5vZGUtMi5leGFtcGxlLm5ldEnNzMzMzAxEQFHNzMzMzIxSwGABaAJwCHgChQEAAMA/igE7CgJwMhIJMTkyLjAuMi43GgAiDXguZXhhbXBsZS5uZXQqATEwAToFYSBrZXlCC2Egc2lnbmF0dXJlSACQAQCYAQGgAQGqAQCyARQIAhGamZmZmZm5PxkAAAAAAADwP7oBEgkAAAAAAABEQBEAAAAAAIBSwMIBEgkAAAAAAABEQBEAAAAAAIBSwBrxAQoOelZ3QUFBQUFBQUE9PT0SCVVTLUZSRUUjMxoJU29tZXdoZXJlIgAqAlVTMgJVUzoAQhJub2RlLTMuZXhhbXBsZS5uZXRJzczMzMwMREBRzczMzMyMUsBgAWgAcAB4A4UBAADAP4oBOwoCcDMSCTE5Mi4wLjIuNxoAIg14LmV4YW1wbGUubmV0KgExMAE6BWEga2V5QgthIHNpZ25hdHVyZUgAkAEAmAEBoAEBqgEAsgEUCAMRmpmZmZmZuT8ZAAAAAAAA8D+6ARIJAAAAAAAAREARAAAAAACAUsDCARIJAAAAAAAAREARAAAAAACAUsAiCTE5Mi4wLjIuMQ==", "base64");

test("Proton's list of servers: it says which ones are for P2P, and never guesses", async () => {
  const { findInList } = await import("../server/p2p.js");
  for (const [name, answer] of Object.entries({ "US-NY#1": true, "NL#2": false, "US-FREE#3": false, "US-NY#4": null, "US-NY": null, "": null, undefined: null })) {
    assert.equal(findInList(madeUp, name), answer, name);
  }
  assert.equal(findInList(Buffer.alloc(0), "NL#2"), null);
  // Not one server for P2P? Then the numbers mean something else now.
  assert.equal(findInList(madeUp.subarray(248), "NL#2"), null); // the last two of the three
  // Half a list, or rubbish: an error or an answer that's true. Never a wrong one, and it always stops.
  for (let i = 0; i < madeUp.length; i++) {
    const half = madeUp.subarray(0, i);
    let answer = null;
    try {
      answer = findInList(half, "US-NY#1");
    } catch {}
    assert.notEqual(answer, false, `cut off after ${i}`);
  }
});

test("nobody looked for a while, and the log started over: it forgets your server, because you could be on another one", async (t) => {
  const { isP2p } = await import("../server/p2p.js");
  const folder = await mkdtemp(path.join(tmpdir(), "proton-"));
  t.after(() => rm(folder, { recursive: true }));
  await writeFile(path.join(folder, "Servers.you.bin"), madeUp);
  const minutes = 60_000;
  assert.equal(await isP2p(connectedTo("NL#2"), folder, null, 1 * minutes), false);
  assert.equal(await isP2p("a new log", folder, null, 2 * minutes), false);
  assert.equal(await isP2p("a new log", folder, null, 200 * minutes), null); // qBittorrent was closed, so nobody read the log
  assert.equal(await isP2p(connectedTo("US-NY#1"), folder, null, 201 * minutes), true);
});

test("from Proton's own folder to an answer. It remembers your server, because the log only goes back a few hours", async (t) => {
  const { readProton } = await import("../server/proton.js");
  const folder = await mkdtemp(path.join(tmpdir(), "proton-"));
  t.after(() => rm(folder, { recursive: true }));
  for (const name of ["Logs", "Storage"]) await mkdir(path.join(folder, name));
  const write = (words) => writeFile(path.join(folder, "Logs", "client-logs.txt"), words);
  const look = async () => (await readProton(folder)).p2p;
  await write(logLine("Status updated to Disconnected."));
  assert.equal(await look(), null);
  await writeFile(path.join(folder, "Storage", "Servers.somebody.bin"), "rubbish");
  await utimes(path.join(folder, "Storage", "Servers.somebody.bin"), 1, 1); // somebody else's, from long ago
  await writeFile(path.join(folder, "Storage", "Servers.you.bin"), madeUp);
  await write(connectedTo("US-NY#1"));
  assert.equal(await look(), true);
  await write(connectedTo("NL#2"));
  assert.equal(await look(), false);
  await write("a new log, with nothing in it yet");
  assert.equal(await look(), false);
  const soon = new Date().toISOString();
  await write(`${connectedTo("US-NY#1")}\n${soon} | INFO  | PROCESS.COMM | Received PortForwarding Status 'SleepingUntilRefresh' triggered at 'x', Port pair 36652->36652, expiring`);
  assert.equal(await look(), true); // with a port you don't need the list
  await write("a new log again");
  assert.equal(await look(), true); // it saw the other server too, while you had a port
  await write(`${soon} | INFO  | PROCESS.COMM | Received PortForwarding Status 'SleepingUntilRefresh' triggered at 'x', Port pair 36652->36652, expiring\n${connectedTo("NL#2")}`);
  const { p2p, port } = await readProton(folder);
  assert.deepEqual([p2p, port], [false, null]); // you switched a few seconds ago, and that port was from the other server
  await write(connectedTo("SE#9")); // one that isn't on the list
  assert.equal(await look(), null);
  await write(logLine("Status updated to Disconnected."));
  assert.equal(await look(), null);
});

test("qBittorrent closed while it was looking for your VPN again: it gets its own card back, whatever VPN that is", async (t) => {
  const { pc, world } = await startAll(t);
  world.cards.push({ name: "NordLynx", value: "nord-card", addresses: ["10.9.0.5"] }, { name: "Ethernet", value: "eth-card", addresses: ["192.168.1.22"] });
  const qbittorrent = { type: "qbittorrent", name: "qBittorrent", address: world.addresses.qbittorrent, key: "pretend-key" };
  const box = { light: () => ({ name: "VPN on", state: "on" }) };
  const again = "looking-again";
  for (const [name, card, more] of [
    ["NordLynx", "nord-card"], ["ProtonVPN", "vpn-card"],
    ["Ethernet", again], ["", again], ["Something else", again], // not your VPN? Then it keeps waiting
    ["ProtonVPN", again, { box }], // in a VPN box it isn't ours
  ]) {
    world.network.current_network_interface = again;
    world.tiedName = name;
    await lookAgain({ qbittorrent, pc, ...more });
    assert.equal(world.network.current_network_interface, card, `${name}${more ? " in a box" : ""}`);
  }
});
