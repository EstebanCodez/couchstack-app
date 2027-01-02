import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { openSettings } from "../server/settings.js";

const radarr = { type: "radarr", name: "Radarr", address: "http://127.0.0.1:7878", key: "pretend-key" };


// A folder with settings in it. It's gone when the test ends.
async function makeFolder(t) {
  const folder = await fs.mkdtemp(path.join(tmpdir(), "couchstack-"));
  t.after(() => fs.rm(folder, { recursive: true }));
  const { save } = await openSettings(folder);
  await save(radarr);
  return folder;
}

const damage = {
  "half a file": (text) => text.slice(0, 40),
  "only zeros": (text) => "\0".repeat(text.length),
  "a comma too many": (text) => text.replace("]", ",]"),
};
for (const [what, breakIt] of Object.entries(damage)) {
  test(`${what} in apps.json: it starts without it, and keeps the old one`, async (t) => {
    const said = t.mock.method(console, "error", () => {});
    const folder = await makeFolder(t);
    const file = path.join(folder, "apps.json");
    const damaged = breakIt(await fs.readFile(file, "utf8"));
    await fs.writeFile(file, damaged);

    const { apps, save } = await openSettings(folder);
    assert.deepEqual(apps, []);
    assert.match(said.mock.calls[0].arguments[0], /^apps\.json is damaged/);
    assert.equal(await fs.readFile(`${file}.broken`, "utf8"), damaged);

    await save(radarr);
    assert.equal((await openSettings(folder)).apps.length, 1, "and the next start is a normal one");
  });
}

test("a drive that's full: it says so, and the old settings stay whole", async (t) => {
  const folder = await makeFolder(t);
  const { save, getSecret, apps } = await openSettings(folder);
  t.mock.method(fs, "writeFile", async () => {
    throw Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" });
  });
  syncBuiltinESMExports(); // so settings.js gets this one too
  await assert.rejects(save({ ...radarr, address: "http://127.0.0.1:9999", key: "a-new-key" }), /your Windows drive is full/);
  t.mock.restoreAll();
  syncBuiltinESMExports();
  assert.equal((await openSettings(folder)).apps[0].address, radarr.address);
  assert.equal(getSecret("RADARR_API_KEY"), radarr.key); // or the next save thinks that the new one is on your drive already
  assert.equal(apps[0].address, radarr.address); // and the next save would put the new address on your drive anyway
});

test("a virus scanner that's still looking at the file: it tries again, and then it's saved", async (t) => {
  const folder = await makeFolder(t);
  const { save } = await openSettings(folder);
  const { rename } = fs;
  let tries = 0;
  t.mock.method(fs, "rename", async (from, to) => {
    if (++tries < 3) throw Object.assign(new Error("EPERM: operation not permitted, rename"), { code: "EPERM" });
    return rename(from, to);
  });
  syncBuiltinESMExports();
  await save({ ...radarr, address: "http://127.0.0.1:9999" });
  t.mock.restoreAll();
  syncBuiltinESMExports();
  assert.equal((await openSettings(folder)).apps[0].address, "http://127.0.0.1:9999");
});
