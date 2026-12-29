// The folder of a movie that you removed. Radarr deletes it, and sometimes an empty one stays.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { clearFolder } from "../server/emptyfolder.js";

const radarr = { address: "http://127.0.0.1:7878" };
const soon = [0, 0, 0];

async function makeFolder(t) {
  const home = await mkdtemp(join(tmpdir(), "couchstack-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const path = join(home, "Nosferatu (1922)");
  await mkdir(path);
  return path;
}

test("an empty folder goes, and no folder is fine too", async (t) => {
  const path = await makeFolder(t);
  await clearFolder(radarr, path, soon);
  assert.equal(existsSync(path), false);
  await clearFolder(radarr, path, soon);
});

test("is anything still in there? Then it stays, with the file", async (t) => {
  const path = await makeFolder(t);
  await writeFile(join(path, "holiday.mkv"), "mine");
  await clearFolder(radarr, path, soon);
  assert.equal(existsSync(join(path, "holiday.mkv")), true);
});

test("Radarr is still busy with it: then it goes a moment later", async (t) => {
  const path = await makeFolder(t);
  const file = join(path, "last.srt");
  await writeFile(file, "words");
  const busy = clearFolder(radarr, path, [0, 0.3]);
  await new Promise((done) => setTimeout(done, 100));
  await rm(file);
  await busy;
  assert.equal(existsSync(path), false);
});

test("a show: its empty seasons go too, but not one that still has an episode", async (t) => {
  const path = await makeFolder(t);
  for (const season of ["Season 1", "Season 2"]) {
    await mkdir(join(path, season));
    if (process.platform === "win32") execFileSync("attrib", ["+r", join(path, season)]);
  }
  const episode = join(path, "Season 2", "one.mkv");
  await writeFile(episode, "mine");
  await clearFolder(radarr, path, soon);
  assert.equal(existsSync(episode), true);
  await rm(episode);
  await clearFolder(radarr, path, soon);
  assert.equal(existsSync(path), false);
});

test("Radarr on another PC: a folder with the same name here isn't that one", async (t) => {
  const path = await makeFolder(t);
  await clearFolder({ address: "http://192.168.1.20:7878" }, path, soon);
  assert.equal(existsSync(path), true);
});

test("a folder that Windows calls read-only goes too, like the ones in OneDrive", async (t) => {
  const path = await makeFolder(t);
  if (process.platform === "win32") execFileSync("attrib", ["+r", path]);
  else await chmod(path, 0o555);
  await clearFolder(radarr, path, soon);
  assert.equal(existsSync(path), false);
});
