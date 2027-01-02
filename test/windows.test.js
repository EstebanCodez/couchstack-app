import test, { after } from "node:test";
import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { findApps } from "../server/finder.js";

// The real functions, in a folder of their own. With an empty PATH they can't find any program that Windows has.
// So whatever happens in here, your own PC never notices. They look at these names when they're loaded, so that's last.
const folder = await mkdtemp(path.join(tmpdir(), "couchstack-"));
after(() => rm(folder, { recursive: true }));
const [ProgramData, APPDATA] = ["everybody", "yours"].map((name) => path.join(folder, name));
Object.assign(process.env, { ProgramData, APPDATA, PATH: "" });
const { windows, foldersIn } = await import("../server/windows.js");
let firstOfSonarr; // what we write for a new one

test("a new qBittorrent can't download anything yet, and your password isn't in its file", async () => {
  // It wants to start with your PC from now on. For that it asks a program of Windows, and in here that one is missing.
  await assert.rejects(windows.writeFirstSettings({ name: "sam", password: "correcthorse" }, "not-picked-yet", "D:\\data\\downloads"), { code: "ENOENT" });
  const lines = (await readFile(`${APPDATA}\\qBittorrent\\qBittorrent.ini`, "utf8")).split("\r\n");
  const wanted = ["Session\\Interface=not-picked-yet", "Session\\DefaultSavePath=D:/data/downloads", "Session\\QueueingSystemEnabled=false", "WebUI\\Address=127.0.0.1", "WebUI\\Username=sam"];
  for (const line of wanted) assert.ok(lines.includes(line), line);
  assert.ok(!lines.join().includes("correcthorse"));
});

test("a new Sonarr only opens its door to this PC", async () => {
  await windows.keepInside("Sonarr", 8989);
  firstOfSonarr = await readFile(`${ProgramData}\\Sonarr\\config.xml`, "utf8");
  assert.match(firstOfSonarr, /<BindAddress>127\.0\.0\.1</);
  assert.match(firstOfSonarr, /<LaunchBrowser>False</); // or it opens your browser every time you sign in
});

test("did you have settings already? Then those stay", async () => {
  const mine = { [`${APPDATA}\\qBittorrent\\qBittorrent.ini`]: "[Preferences]", [`${ProgramData}\\Sonarr\\config.xml`]: "<Config></Config>" };
  for (const [file, text] of Object.entries(mine)) {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, text);
  }
  await windows.writeFirstSettings({ name: "sam", password: "correcthorse" }, "not-picked-yet", "D:\\data\\downloads");
  await windows.keepInside("Sonarr", 8989);
  for (const [file, text] of Object.entries(mine)) assert.equal(await readFile(file, "utf8"), text);
});

test("Windows says where a program is in three ways, and any of them will do", () => {
  const text = [
    'D:\\Apps\\qBittorrent|"D:\\Apps\\qBittorrent\\qbittorrent.exe",0|"D:\\Apps\\qBittorrent\\uninst.exe"',
    "|C:\\Program Files (x86)\\qBittorrent\\qbittorrent.exe,0|C:\\Program Files (x86)\\qBittorrent\\uninst.exe /S",
    "||MsiExec.exe /X{1234}",
    "E:\\Radarr\\bin\\||",
  ].join("\r\n");
  const old = "C:\\Program Files (x86)\\qBittorrent";
  assert.deepEqual(foldersIn(text), [...Array(3).fill("D:\\Apps\\qBittorrent"), old, old, "E:\\Radarr\\bin\\"]);
  assert.deepEqual(foldersIn(""), []);
});

test("Windows doesn't get qBittorrent: the settings you had come back", async (t) => {
  t.mock.method(console, "error", () => {});
  const file = `${APPDATA}\\qBittorrent\\qBittorrent.ini`;
  await writeFile(file, "mine");
  await assert.rejects(windows.writeFirstSettings({ name: "sam", password: "correcthorse" }, "not-picked-yet", "D:\\data\\downloads", true), { code: "ENOENT" });
  assert.match(await readFile(file, "utf8"), /not-picked-yet/);
  await assert.rejects(windows.install(["qbittorrent"]), /^Error: Nothing was installed/);
  assert.equal(await readFile(file, "utf8"), "mine");
});

test("your own qBittorrent is open, and Windows doesn't know its folder: nothing changes, and it says what to do", async (t) => {
  const file = `${APPDATA}\\qBittorrent\\qBittorrent.ini`;
  await writeFile(file, "mine");
  // Here Windows says that it's open. No mock.method, because that one still asks the real Windows.
  const { execFile } = childProcess;
  childProcess.execFile = (program, words, options, done) => done(null, { stdout: program === "tasklist" ? "qbittorrent.exe   1234 Console" : "" });
  syncBuiltinESMExports(); // so windows.js gets this one too
  t.after(() => {
    childProcess.execFile = execFile;
    syncBuiltinESMExports();
  });
  await assert.rejects(windows.writeFirstSettings({ name: "sam", password: "correcthorse" }, "not-picked-yet", "D:\\data\\downloads", true), /^Error: qBittorrent is open/);
  assert.equal(await readFile(file, "utf8"), "mine");
});

test("a qBittorrent that you uninstalled once: its old settings get another name, and the new one gets yours", async (t) => {
  const texts = async () => {
    const names = (await readdir(folder, { recursive: true })).filter((name) => name.includes("qBittorrent.ini"));
    return Promise.all(names.sort().map((name) => readFile(path.join(folder, name), "utf8")));
  };
  await writeFile(`${APPDATA}\\qBittorrent\\qBittorrent.ini`, "[Preferences]\r\nWebUI\\Enabled=false");
  await assert.rejects(windows.writeFirstSettings({ name: "sam", password: "correcthorse" }, "not-picked-yet", "D:\\data\\downloads", true), { code: "ENOENT" });
  const [now, old] = await texts();
  assert.match(now, /WebUI\\Enabled=true/);
  assert.match(old, /WebUI\\Enabled=false/);

  // Can't those old ones go away? Then it would start with them, and download without a VPN. So that's a no.
  t.mock.method(console, "error", () => {});
  t.mock.method(Date, "now", () => 7);
  await mkdir(`${APPDATA}\\qBittorrent\\qBittorrent.ini.7.old`);
  await assert.rejects(windows.writeFirstSettings({ name: "sam", password: "correcthorse" }, "not-picked-yet", "D:\\data\\downloads", true), /in the way/);
});

test("Windows didn't get Sonarr after all: its settings file still says at which door it will be", async () => {
  const pc = { doorsOf: () => [1], readConfig: async (name) => (name === "Sonarr" ? firstOfSonarr : null) };
  const sonarr = (await findApps({}, async () => {}, pc)).find((app) => app.type === "sonarr");
  assert.equal(sonarr.address, "http://127.0.0.1:8989");
});

test("the folders for movies and shows get a small file, because Jellyfin skips an empty one", async () => {
  const [downloads, movies, tv] = ["downloads", "movies", "tv"].map((name) => path.join(folder, "data", name));
  await windows.makeFolders({ downloads, movies, tv });
  await windows.makeFolders({ downloads, movies, tv }); // a second time is fine
  assert.deepEqual(await Promise.all([downloads, movies, tv].map((one) => readdir(one))), [[], [".ready"], [".ready"]]);
});

test("on a Mac or on Linux there's no list of drives", async (t) => {
  t.mock.property(process, "platform", "linux");
  assert.equal(await windows.drives(), null);
});
