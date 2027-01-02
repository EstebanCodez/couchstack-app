import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { setTimeout as wait } from "node:timers/promises";
import { makeUpdate } from "../server/update.js";

const newer = async () => ({ version: "0.2.0", link: "https://example.com/" });
const free = () => false;

// A pretend installer. It writes down what it was asked to do.
function pretend(more) {
  const done = [];
  return { done, download: async (tell) => { done.push("download"); tell(47); }, restart: async () => { done.push("restart"); }, ...more };
}
const make = (more) => {
  const jobs = makeUpdate({ newer, isBusy: free, patience: 5, ...more });
  return { look: jobs["GET /api/newer"], click: jobs["POST /api/update"] };
};

test("nothing happens until you click", async () => {
  const installer = pretend();
  const { look } = make({ installer });
  assert.equal((await look()).canInstall, true);
  await wait(10);
  assert.deepEqual(installer.done, []);
});

test("a click gets it, and then opens the new one", async () => {
  const installer = pretend();
  const { look, click } = make({ installer, patience: 10_000 });
  assert.equal((await click()).step !== null, true);
  await wait(10);
  assert.deepEqual(installer.done, ["download", "restart"]);
  const { step, percent } = await look();
  assert.deepEqual({ step, percent }, { step: "opening", percent: 40 });
});

test("two clicks get it once", async () => {
  const installer = pretend();
  const { click } = make({ installer, patience: 10_000 });
  await Promise.all([click(), click()]);
  await wait(10);
  assert.deepEqual(installer.done, ["download", "restart"]);
});

test("no internet halfway? It says so, and you can try again", async (t) => {
  t.mock.method(console, "error", () => {});
  let works = false;
  const installer = pretend({ download: async () => { if (!works) throw new Error("net::ERR_INTERNET_DISCONNECTED"); } });
  const { look, click } = make({ installer, patience: 10_000 });
  await click();
  await wait(10);
  assert.deepEqual(installer.done, []);
  assert.equal((await look()).problem, "Update failed");
  works = true;
  await click();
  await wait(10);
  assert.deepEqual(installer.done, ["restart"]);
  assert.equal((await look()).problem, null);
});

test("the app didn't close? Then it doesn't wait forever", async (t) => {
  t.mock.method(console, "error", () => {});
  const { look, click } = make({ installer: pretend() });
  await click();
  await wait(50);
  const { step, problem } = await look();
  assert.deepEqual({ step, problem }, { step: null, problem: "Update failed" });
});

test("it never closes the app while Set it all up is busy", async (t) => {
  t.mock.method(console, "error", () => {});
  let busy = true;
  const before = pretend();
  await make({ installer: before, isBusy: () => busy }).click();
  await wait(10);
  assert.deepEqual(before.done, []);

  busy = false;
  const halfway = pretend({ download: async () => { busy = true; } });
  await make({ installer: halfway, isBusy: () => busy }).click();
  await wait(10);
  assert.deepEqual(halfway.done, []);
});

test("you click while Set it all up is busy: it says so, and nothing failed", async (t) => {
  t.mock.method(console, "error", () => {});
  let busy = true;
  const installer = pretend();
  const { look, click } = make({ installer, isBusy: () => busy });
  await click();
  await wait(10);
  const { step, problem, hasFailed } = await look();
  assert.deepEqual({ step, problem, hasFailed }, { step: null, problem: "Setup isn't done yet", hasFailed: false });
  busy = false;
  assert.equal((await look()).problem, null); // it's done, so your page doesn't say that anymore
  await click();
  await wait(50);
  assert.deepEqual(installer.done, ["download", "restart"]);
  assert.equal((await look()).hasFailed, true); // this pretend one never closes
});

test("your drive is nearly full: it says that, and the app stays open", async (t) => {
  t.mock.method(console, "error", () => {});
  const restart = async () => { throw Object.assign(new Error("full"), { code: "ENOSPC" }); };
  const { look, click } = make({ installer: pretend({ restart }) });
  await click();
  await wait(50);
  const { step, problem, hasFailed } = await look();
  assert.deepEqual({ step, problem, hasFailed }, { step: null, problem: "Not enough space on your C: drive", hasFailed: false });
});

test("in your browser there's a link and no button, and without a newer version there's nothing", async () => {
  const inBrowser = make({ installer: undefined });
  assert.equal((await inBrowser.look()).canInstall, false);
  assert.equal((await inBrowser.click()).step, null);
  const installer = pretend();
  const upToDate = make({ installer, newer: async () => ({}) });
  assert.deepEqual(await upToDate.click(), {});
  assert.deepEqual(installer.done, []);
});

// The button is on two pages, and everything it needs has to be in the release.
test("nothing is missing for the button", async () => {
  const read = (name) => readFile(new URL(`../${name}`, import.meta.url), "utf8");
  for (const page of ["index.html", "setup.html"]) {
    assert.ok((await read(`public/${page}`)).includes('<button id="update"'), `public/${page} needs the button with id="update"`);
  }
  const { build } = JSON.parse(await read("package.json"));
  assert.equal(build.publish, "github", 'package.json needs "publish": "github" inside "build", or your app doesn\'t know where to look');
  const release = await read(".github/workflows/release.yml");
  const setup = build.nsis.artifactName.replace("${ext}", "exe"); // you may have given your app another name
  for (const file of [`dist/${setup}.blockmap`, "dist/latest.yml"]) {
    assert.ok(release.includes(file), `release.yml has to put ${file} in the release`);
  }
});
