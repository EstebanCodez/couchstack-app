// An old VPN can leave its card behind in Windows, with an address and all. It isn't connected, so it may not count.
import test from "node:test";
import assert from "node:assert/strict";
import { startAll } from "../fakes/all.js";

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
