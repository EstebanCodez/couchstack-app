// You closed the page on your phone. This is the way back.
import test from "node:test";
import assert from "node:assert/strict";
import { startAll } from "../fakes/all.js";

async function pair(ask) {
  const { answer: codes } = await ask("/api/phones/add", {});
  const { origin, hash } = new URL(codes[0].link);
  const code = new URLSearchParams(hash.slice(1)).get("code");
  const reply = await fetch(`${origin}/api/pair`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) });
  await ask("/api/phones/answer", { yes: true, name: "Mine" });
  return { origin, cookie: reply.headers.get("set-cookie").split(";")[0] };
}

test("a paired phone gets back in with a plain address, and it's still on the list once", async (t) => {
  const { ask } = await startAll(t);
  const { origin, cookie } = await pair(ask);
  const { answer: [first] } = await ask("/api/phones/open", {});
  assert.equal(first.link, origin, "no code in it, so nothing in it can expire");
  assert.equal((await fetch(first.link)).status, 200);
  assert.equal((await fetch(`${first.link}/api/status`, { headers: { Cookie: cookie } })).status, 200);
  const { answer } = await ask("/api/phones");
  assert.deepEqual([answer.list.length, answer.code], [1, false]);
});

test("a phone that isn't paired gets nothing with it", async (t) => {
  const { ask } = await startAll(t);
  await pair(ask);
  const { answer: [first] } = await ask("/api/phones/open", {});
  assert.equal((await fetch(`${first.link}/api/status`)).status, 401);
  assert.equal((await fetch(`${first.link}/api/phones/open`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).status, 401);
});

test("no phones yet: it says what to do first, and the door stays shut", async (t) => {
  const { ask } = await startAll(t);
  const { answer } = await ask("/api/phones/open", {});
  assert.match(answer.error, /Click Add a phone first/);
});
