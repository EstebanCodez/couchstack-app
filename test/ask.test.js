import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import http from "node:http";

// ask.js belongs to the page. It reads the address bar to see if it's on a phone, and it listens to clicks. So here it gets both.
let click, press;
async function pageAt(hostname) {
  globalThis.location = { hostname };
  globalThis.addEventListener = (name, hear) => (name === "click" ? (click = hear) : (press = hear));
  return import(`../public/ask.js?${hostname}`);
}

// A pretend PC. Without an answer it says nothing at all, like one that's asleep.
async function makePC(t, answer) {
  const pc = http.createServer((req, res) => answer && res.end(answer)).listen(0);
  await once(pc, "listening");
  t.after(() => {
    pc.close();
    pc.closeAllConnections();
  });
  return `http://127.0.0.1:${pc.address().port}`;
}

test("the second click of a double click doesn't count", async () => {
  await pageAt("localhost");
  const stops = (detail, y = 0) => {
    let count = 0;
    press({ clientX: 100, clientY: y });
    click({ detail, preventDefault: () => count++, stopPropagation: () => count++ });
    return count;
  };
  assert.deepEqual([0, 1, 2, 3].map((detail) => stops(detail)), [0, 0, 2, 2]); // 0 is the keyboard
  assert.deepEqual([stops(1, 300), stops(2, 346), stops(3, 346)], [0, 0, 2]); // two seasons, tapped quickly on an Android phone
});

test("a PC that's asleep doesn't keep your phone waiting", { timeout: 5000 }, async (t) => {
  const asleep = await makePC(t);
  const { ask } = await pageAt("192.168.1.20");
  const lost = (problem) => problem.cause === "lost" && /Your PC isn't answering/.test(problem.message);
  await assert.rejects(ask(asleep, null, 0.1), lost);
  await assert.rejects(ask(asleep, { number: 653 }, 0.1), lost);
});

test("an iPhone that's too old for the time limit can still ask", async (t) => {
  const { timeout } = AbortSignal;
  AbortSignal.timeout = undefined;
  t.after(() => (AbortSignal.timeout = timeout));
  const { ask } = await pageAt("192.168.1.20");
  assert.deepEqual(await ask(await makePC(t, '{"fine":true}')), { fine: true });
});

test("your own PC never gives up on a slow answer", async (t) => {
  t.mock.method(AbortSignal, "timeout", () => assert.fail("there's no limit here"));
  const { ask } = await pageAt("localhost");
  assert.deepEqual(await ask(await makePC(t, '{"fine":true}')), { fine: true });
});
