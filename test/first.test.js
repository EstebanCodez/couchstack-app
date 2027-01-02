// The first time: no menu and no other pages, until setup is over.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { startAll } from "../fakes/all.js";
import { openSettings } from "../server/settings.js";

const others = ["", "index.html", "library.html", "phones.html", "about.html", "copies.html"];
const pageAt = (ask, name) => ask.page(`/${name}`);
const isSetup = (page) => page.includes('src="fresh.js"');

// Like startAll, but the address stays right after a restart.
async function open(t, options) {
  const all = await startAll(t, options);
  all.ask.page = async (place) => (await fetch(all.homeNow() + place)).text();
  all.ask.where = () => all.homeNow();
  return all;
}
const stepOf = async (ask) => (await ask("/api/fresh")).answer.first;
const goTo = (ask, step) => ask("/api/first", { step });

test("a new PC only gets the pages for setup, and none of them has a menu", async (t) => {
  const { ask } = await open(t, { fresh: true });
  for (const name of others) assert.ok(isSetup(await pageAt(ask, name)), `/${name} has to wait`);
  for (const name of ["fresh", "setup", "vpn", "checkup"]) {
    const page = await pageAt(ask, `${name}.html`);
    assert.match(page, /<nav class="first">/, name);
    assert.ok(page.includes(`src="${name}.js"`), `${name}.html is one that you need during setup`);
  }
  assert.ok(isSetup(await pageAt(ask, "")));
  const picture = await fetch(new URL("/icon.png", ask.where())); // only pages change on their way out
  assert.deepEqual(Buffer.from(await picture.arrayBuffer()), await readFile(new URL("../public/icon.png", import.meta.url)));
});

test("connect your apps, then the last things, and then it's the whole app. It stays that way after a restart", async (t) => {
  const { ask, restart } = await open(t, { fresh: true });
  for (const step of ["rest", "over"]) assert.equal((await goTo(ask, step)).number, 400, "not without an app");
  await ask("/api/find", {});
  assert.ok(isSetup(await pageAt(ask, "")), "finding an app isn't the end of setup");
  await restart();
  assert.equal(await stepOf(ask), "apps", "you closed it halfway, so you go on where you were");
  for (const step of ["", "home", "apps", null]) assert.equal((await goTo(ask, step)).number, 400, `there's no step ${step}`);

  assert.equal((await goTo(ask, "rest")).number, 200);
  await restart();
  assert.equal(await stepOf(ask), "rest");
  assert.ok(isSetup(await pageAt(ask, "library.html")));

  assert.equal((await goTo(ask, "over")).number, 200);
  await restart();
  assert.match(await pageAt(ask, ""), /src="page\.js"/);
  for (const name of others) assert.ok(!isSetup(await pageAt(ask, name)), name);
  assert.match(await pageAt(ask, "about.html"), /<nav>/);
  await goTo(ask, "rest");
  assert.match(await pageAt(ask, ""), /src="page\.js"/, "once it's over, it never comes back");
});

test("you had apps before this was there: nothing changes, and it writes that down", async (t) => {
  const { ask } = await open(t);
  assert.match(await pageAt(ask, ""), /src="page\.js"/);
  assert.match(await pageAt(ask, "vpn.html"), /<nav>/);
  for (const step of [undefined, null, "foo", 5]) {
    const { makeFirst } = await import("../server/first.js");
    const first = { step };
    let saved;
    const { now } = makeFirst({ stack: { list: [{}] }, first, save: async () => (saved = { ...first }) });
    assert.deepEqual([now().first, saved.step], ["over", "over"], `step ${step}`);
  }
});

test("the big button stopped halfway: that's still there after a restart, until it gets to the end", async () => {
  const { makeFirst } = await import("../server/first.js");
  const first = {};
  const make = () => makeFirst({ stack: { list: [{}] }, first, save: async () => {} });
  Object.assign(first, { step: "rest" });
  await make().begin();
  assert.deepEqual(make().now(), { first: "apps", halfway: true });
  await make().finish();
  assert.deepEqual(make().now(), { first: "rest", halfway: false });
  await make().job({ body: { step: "over" } });
  await make().begin(); // from the whole app you can press the button too, and then you keep your menu
  assert.deepEqual(make().now(), { first: "over", halfway: false });
});

test("it can't be saved: then it didn't happen, and the next click tries again", async () => {
  const { makeFirst } = await import("../server/first.js");
  let isFull = true;
  const first = { step: "rest" };
  const { job, now } = makeFirst({ stack: { list: [{}] }, first, save: async () => { if (isFull) throw new Error("full"); } });
  await assert.rejects(job({ body: { step: "over" } }));
  assert.equal(now().first, "rest");
  isFull = false;
  await job({ body: { step: "over" } });
  assert.equal(now().first, "over");
});

test("your drive is full the very first time: setup didn't stop halfway, and who had apps before is past it", async (t) => {
  const { makeFirst } = await import("../server/first.js");
  t.mock.method(console, "error", () => {});
  const save = async () => { throw new Error("full"); };
  const first = {};
  const { begin, now } = makeFirst({ stack: { list: [] }, first, save });
  await assert.rejects(begin("D:"));
  assert.deepEqual([now(), first.drive], [{ first: "apps", halfway: false }, undefined]);
  const over = makeFirst({ stack: { list: [{}] }, first: { step: "over", drive: "D:", halfway: true }, save });
  assert.deepEqual(over.last(), { drive: "D:" }); // the next app goes to the same drive
  const old = makeFirst({ stack: { list: [{}] }, first: {}, save });
  await new Promise((done) => setTimeout(done, 5));
  assert.equal(old.now().first, "over");
});

test("a damaged first.json doesn't keep Couchstack shut", async (t) => {
  const folder = await mkdtemp(path.join(tmpdir(), "couchstack-"));
  t.after(() => rm(folder, { recursive: true }));
  t.mock.method(console, "error", () => {});
  await writeFile(path.join(folder, "first.json"), "{ oops");
  assert.deepEqual((await openSettings(folder)).first, {});
  for (const text of ["null", "5", '""', "[]"]) {
    await writeFile(path.join(folder, "first.json"), text);
    assert.deepEqual((await openSettings(folder)).first, {}, text);
  }
});
