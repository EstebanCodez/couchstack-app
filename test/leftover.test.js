// An old VPN can leave its card behind in Windows, with an address and all. It isn't connected, so it may not count.
import test from "node:test";
import assert from "node:assert/strict";
import { hostname, networkInterfaces } from "node:os";
import { startAll } from "../fakes/all.js";
import * as qbittorrent from "../server/qbittorrent.js";

const old = { name: "OldVPN", value: "iftype53_32771", addresses: ["10.9.0.7"] };
const names = ({ answer }) => answer.cards.map((card) => card.name);

test("a VPN that isn't connected isn't on the list, and you can't pick it", async (t) => {
  const { ask, world } = await startAll(t);
  world.cards.push(old);
  assert.deepEqual(names(await ask("/api/vpn")), ["OldVPN", "ProtonVPN"]); // this one is connected
  world.asleep.push(old.name);
  assert.deepEqual(names(await ask("/api/vpn")), ["ProtonVPN"]);
  assert.equal((await ask("/api/vpn", { card: old.value })).number, 400);
  assert.equal(world.network.current_network_interface, "vpn-card");
});

test("did you pick it before? Then it says off everywhere, until you pick the one that's on", async (t) => {
  const { ask, world } = await startAll(t);
  world.cards.push(old);
  world.asleep.push(old.name);
  world.network.current_network_interface = old.value;
  assert.equal((await ask("/api/vpn")).answer.light.name, "VPN off");
  assert.equal((await ask("/api/status")).answer.lights.at(-1).name, "VPN off");
  assert.equal((await ask("/api/checkup", {})).answer.find((one) => one.id === "vpn").wrong, "Downloads are paused.");
  assert.equal((await ask("/api/vpn", { card: "vpn-card" })).answer.light.name, "VPN on");
});

test("qBittorrent on another computer: this PC knows nothing about its cards, so none of them goes away", async (t) => {
  const { ask, pc } = await startAll(t);
  for (const here of [null, [], ["eth0"]]) {
    pc.cardsUp = () => here;
    const { cards, light } = (await ask("/api/vpn")).answer;
    assert.deepEqual([cards.length, light.name], [1, "VPN on"]);
  }
});

const { checkVpn, isElsewhere } = qbittorrent;

test("only an address that's surely not one of this PC's own is another PC", () => {
  const own = Object.values(networkInterfaces()).flat().map(({ address, family }) => (family === "IPv6" ? `[${address.split("%")[0]}]` : address));
  for (const host of [...own, "localhost", "127.0.0.1", "127.0.0.2", "0.0.0.0", "[::1]", "[::]", "[::ffff:127.0.0.1]", hostname(), "desktop-abc", "my-nas.local"]) {
    assert.equal(isElsewhere({ address: `http://${host}:8080` }), false, host); // a name can be this PC too, so then it still gets checked
  }
  for (const host of ["192.0.2.7", "[2001:db8::7]"]) assert.equal(isElsewhere({ address: `http://${host}:8080` }), true, host);
});

test("two PCs can both have an Ethernet: a VPN that's on over there isn't off. On this PC it is", async (t) => {
  const { world } = await startAll(t);
  world.cards.push({ name: "Ethernet", value: "ethernet_1", addresses: ["192.0.2.7"] });
  const pc = { cardsUp: () => ["Ethernet"], has: () => false };
  const real = new URL(world.addresses.qbittorrent).host;
  const fetch = globalThis.fetch;
  t.mock.method(globalThis, "fetch", (address, options) => fetch(address.replace("192.0.2.7:8080", real), options));
  const check = async (address) => (await checkVpn({ type: "qbittorrent", name: "qBittorrent", address, key: "pretend-key" }, pc)).name;
  assert.equal(await check("http://192.0.2.7:8080"), "VPN on");
  assert.equal(await check(`http://${real}`), "VPN off");
  world.vpn = false; // and over there it can be off too
  assert.equal(await check("http://192.0.2.7:8080"), "VPN off");
});
