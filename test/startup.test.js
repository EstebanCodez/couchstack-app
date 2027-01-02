// Couchstack starts with your PC, because qBittorrent needs it. It switches that on one time, and after that you decide.
import assert from "node:assert/strict";
import { test } from "node:test";
import { startAll } from "../fakes/all.js";
import { pretendLogin } from "../fakes/pc.js";

const message = "Couchstack starts with your PC now";
const soon = () => new Promise((done) => setTimeout(done, 50));

test("your first app is connected: it goes on, and that happens once", async (t) => {
  const login = pretendLogin();
  const { ask, restart, world } = await startAll(t, { fresh: true, login });
  await ask("/api/find", {});
  assert.deepEqual([login.turns, world.told], [[true], undefined]); // you're looking at the page, so you don't get a message
  assert.deepEqual((await ask("/api/startup")).answer, { canChoose: true, isOn: true });

  assert.deepEqual((await ask("/api/startup", { isOn: false })).answer, { canChoose: true, isOn: false });
  await restart();
  await soon();
  await ask("/api/find", {});
  assert.deepEqual(login.turns, [true, false]); // you switched it off, so it stays off
});

test("you had Couchstack before it did this: it goes on by itself, and Windows tells you", async (t) => {
  const login = pretendLogin();
  const { world } = await startAll(t, { login });
  await soon();
  assert.deepEqual([login.turns, world.told], [[true], [message]]);
});

for (const [why, login] of [["it's on already", pretendLogin(true)], ["you switched it off in Windows", Object.assign(pretendLogin(), { isOff: true })]]) {
  test(`${why}: then it leaves that alone`, async (t) => {
    const { world } = await startAll(t, { login });
    await soon();
    assert.deepEqual([login.turns, world.told], [[], undefined]);
  });
}

test("no apps yet: then there's nothing to start for", async (t) => {
  const login = pretendLogin();
  await startAll(t, { fresh: true, login });
  await soon();
  assert.deepEqual(login.turns, []);
});

test("in your own browser there's nothing to choose", async (t) => {
  const { ask } = await startAll(t);
  assert.deepEqual((await ask("/api/startup")).answer, { canChoose: false, isOn: false });
  assert.deepEqual((await ask("/api/startup", { isOn: true })).answer, { canChoose: false, isOn: false });
});
