import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { readdir } from "node:fs/promises";
import http from "node:http";
import { startAll } from "../fakes/all.js";

const nosferatu = JSON.stringify({ kind: "movie", number: 653 });
const asJson = { "Content-Type": "application/json" };

test("a made-up name gets nothing", async (t) => {
  const { home } = await startAll(t);
  // fetch quietly drops a made-up Host, so this one uses http.get
  const question = http.get(`${home}/api/status`, { headers: { Host: "movies.example" } });
  const [reply] = await once(question, "response");
  reply.resume();
  assert.equal(reply.statusCode, 403);
});

test("another website can't add a movie", async (t) => {
  const { home, world } = await startAll(t);
  const headers = { ...asJson, Origin: "http://movies.example" };
  const reply = await fetch(`${home}/api/add`, { method: "POST", headers, body: nosferatu });
  assert.equal(reply.status, 403);
  assert.equal(world.list.length, 0);
});

test("a form on another page can't either", async (t) => {
  const { home, world } = await startAll(t);
  const headers = { "Content-Type": "text/plain" };
  const reply = await fetch(`${home}/api/add`, { method: "POST", headers, body: nosferatu });
  assert.equal(reply.status, 403);
  assert.equal(world.list.length, 0);
});

test("only the page's own files are handed out", async (t) => {
  const { home } = await startAll(t);
  for (const path of ["/server.js", "/package.json", "/..%2fpackage.json", "/api/keys"]) {
    assert.equal((await fetch(home + path)).status, 404, path);
  }
  for (const name of await readdir(new URL("../public/", import.meta.url))) {
    if (name.startsWith("pair.")) continue; // these two are for phones, and phones have their own door
    const path = name === "index.html" ? "/" : `/${name}`;
    const reply = await fetch(home + path);
    assert.equal(reply.status, 200, `${name} is missing from the list in server.js`);
    assert.match(reply.headers.get("content-security-policy"), /default-src 'self'.*frame-ancestors 'none'/, name);
  }
});

test("the key never leaves the middleman", async (t) => {
  const { home } = await startAll(t);
  for (const path of ["/", "/page.js", "/api/status", "/api/search?q=phantom", "/api/seasons?show=170551"]) {
    const text = await (await fetch(home + path)).text();
    assert.ok(!text.includes("pretend-key"), path);
  }
});
