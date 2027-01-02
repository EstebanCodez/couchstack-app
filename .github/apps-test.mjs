// Does our button really get a newer qBittorrent and Jellyfin? On a real Windows computer, that starts with older ones.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { ask, isAwake } from "../server/apps.js";
import { findNewer, update } from "../server/versions.js";
import { windows } from "../server/windows.js";
import { setUpJellyfin } from "../setup/jellyfin.js";
import { setUpQbittorrent } from "../setup/qbittorrent.js";
import { finish, powershell, step, until } from "./on-windows.mjs";

const flags = "--exact --source winget --silent --accept-package-agreements --accept-source-agreements --disable-interactivity";
const winget = (words) => powershell(`winget ${words} ${flags} | Select-Object -Last 1; "exit $LASTEXITCODE"`);
const who = { name: "practice", password: "popcorn-popcorn" }; // only for this test
const qbittorrent = { name: "qBittorrent", type: "qbittorrent", address: "http://127.0.0.1:8080", key: "" };
const jellyfin = { name: "Jellyfin", type: "jellyfin", address: "http://127.0.0.1:8096", key: "" };
const stack = { pc: windows, qbittorrent, jellyfin };
const folder = "C:\\data"; // Jellyfin may not look in your own folders
mkdirSync(folder, { recursive: true });
const wanted = {}; // the newest one that we'd take

await step("what there is", async () => {
  powershell("winget source update --name winget; Set-ItemProperty HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\System ConsentPromptBehaviorAdmin 0"); // nobody can click Yes here
  const lists = {};
  for (const [type, major] of [["qbittorrent", "5"], ["jellyfin", "12"]]) {
    lists[type] = (await windows.allVersions(type)).filter((one) => one.split(".")[0] === major);
    assert.ok(lists[type].length > 1, `${type}: ${lists[type]}`);
    wanted[type] = lists[type][0];
  }
  winget(`install qBittorrent.qBittorrent --version ${lists.qbittorrent[1]}`);
  winget(`install Jellyfin.Server --version ${lists.jellyfin[1]}`);
  return `qBittorrent ${await windows.versionOf("qbittorrent")} and Jellyfin ${await windows.versionOf("jellyfin")}. The newest: ${JSON.stringify(wanted)}`;
});

await step("both of them set up, the way we do that", async () => {
  await windows.writeFirstSettings(who, "looking-for-a-vpn", folder);
  await windows.open("qbittorrent");
  await until("qBittorrent", () => isAwake(qbittorrent), 90);
  await setUpQbittorrent(qbittorrent, who);
  await ask(qbittorrent, "/api/v2/torrents/add", { method: "POST", form: { urls: `magnet:?xt=urn:btih:${"1".repeat(40)}&dn=pretend` } });
  // While it starts, it says so on a page of its own. That's an answer too, so look who it is.
  await until("Jellyfin", async () => (await (await fetch(`${jellyfin.address}/System/Info/Public`)).json()).ProductName, 120);
  const places = { movies: path.join(folder, "movies"), tv: path.join(folder, "tv") };
  for (const place of Object.values(places)) mkdirSync(place);
  await setUpJellyfin(jellyfin, who, places);
  assert.ok(qbittorrent.key && jellyfin.key, "there's a key missing");
});

await step("there's a newer one of both", async () => {
  const found = { qbittorrent: await findNewer(stack, "qbittorrent"), jellyfin: await findNewer(stack, "jellyfin") };
  assert.deepEqual(found, { qbittorrent: { version: wanted.qbittorrent, isBig: false }, jellyfin: { version: wanted.jellyfin, isBig: false } });
});

const check = async (type) => {
  const start = Date.now();
  await update(stack, type);
  const mine = await windows.versionOf(type);
  assert.equal(await findNewer(stack, type), null, `it's still ${mine}`);
  await ask(stack[type], type === "jellyfin" ? "/System/Info" : "/api/v2/app/preferences"); // is it really back?
  return `${mine}, in ${Math.round((Date.now() - start) / 1000)} s`;
};
const isAsBefore = async () => {
  const settings = await ask(qbittorrent, "/api/v2/app/preferences");
  const [download] = await ask(qbittorrent, "/api/v2/torrents/info");
  assert.equal(settings.current_network_interface, "looking-for-a-vpn"); // still tied. So nothing goes around a VPN
  assert.equal(download?.hash, "1".repeat(40), "the download is gone");
};

await step("the button for qBittorrent", async () => {
  const words = await check("qbittorrent");
  await isAsBefore();
  return words;
});

await step("somebody updated it while it was open: Windows thinks it's new, and the button still works", async () => {
  await ask(qbittorrent, "/api/v2/app/shutdown", { method: "POST" });
  await until("it closes", async () => !(await windows.isOpen("qbittorrent")));
  const older = (await windows.allVersions("qbittorrent"))[1];
  winget(`install qBittorrent.qBittorrent --version ${older} --force`);
  await windows.open("qbittorrent");
  await until("the older one", () => isAwake(qbittorrent), 90);
  const said = winget(`install qBittorrent.qBittorrent --version ${wanted.qbittorrent}`);
  const before = await windows.versionOf("qbittorrent");
  const words = await check("qbittorrent");
  await isAsBefore();
  return `${said.replace(/\s+/g, " ")} and it was ${before}. Then ${words}`;
});

await step("the button for Jellyfin", async () => {
  const words = await check("jellyfin");
  const places = (await ask(jellyfin, "/Library/VirtualFolders")).flatMap((one) => one.Locations);
  assert.equal(places.length, 2, `it has ${places}`); // its settings and its key are still there
  return words;
});
finish();
