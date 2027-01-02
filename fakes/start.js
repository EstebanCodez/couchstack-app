// Starts the five pretend apps and your page, all at once. Nothing here touches your real apps.
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { setTimeout as wait } from "node:timers/promises";
import { start as startApp } from "../server/server.js";
import { startFakes } from "./all.js";
import { swapIn } from "./copies.js";
import { emptyPC } from "./empty.js";
import { pretendLogin, pretendPC } from "./pc.js";
import { connectAll } from "./settings.js";
import { canDownload, movie, makeWorld, minutesAgo, put, show } from "./world.js";

const world = makeWorld();

// Three in your library, from long ago.
for (const [title, gigabytes] of [["The General", 4.4], ["His Girl Friday", 11.8], ["Charade", 9.2]]) {
  put(world, movie(world, title), { wanted: true, stage: "here", asked: minutesAgo(90_000), size: gigabytes * 1024 ** 3 });
}

// Four things you asked for before. One each: long ago, ready, nothing found, downloading.
put(world, movie(world, "The Phantom of the Opera"), { wanted: true, stage: "here", asked: minutesAgo(60_000) });
put(world, movie(world, "Nosferatu"), { wanted: true, stage: "here", asked: minutesAgo(300) });
put(world, show(world, "Pioneer One"), { wanted: true, seasons: [1], asked: minutesAgo(200), looked: minutesAgo(20), rare: true });
put(world, movie(world, "Night of the Living Dead"), { wanted: true, stage: "downloading", percent: 40, asked: minutesAgo(5) });

const { apps } = await startFakes(world);
connectAll(world);

// Our own app. It starts out knowing all five. After "forget" it knows none, like on a new PC.
let app;
let releases = null; // where it looks for a newer version: nowhere, until you type "new version"
const phones = { away: "", list: [] };
const login = pretendLogin(true); // and nothing starts with your PC either
// Nothing gets installed here. It counts to 100, and then it's the newest one.
const pretendInstaller = {
  async download(tell) {
    for (let percent = 0; percent <= 100; percent += 10) {
      tell(percent);
      await wait(500);
    }
  },
  async restart() {
    await wait(2000);
    releases = null;
    await startOurs(apps);
  },
};
async function startOurs(known) {
  if (app) {
    app.close();
    app.closeAllConnections();
    await once(app, "close");
  }
  const save = async (one) => {
    const old = known.findIndex(({ type }) => type === one.type);
    known.splice(old < 0 ? known.length : old, 1, one);
  };
  app = startApp({
    port: 3000,
    apps: known,
    getSecret: () => "pretend-key",
    save,
    pc: pretendPC(world),
    phones,
    releases,
    installer: releases && pretendInstaller,
    login,
  });
  await once(app, "listening");
}
await startOurs(apps);

// The page looks every five seconds. So some steps have to last a bit, or you never see them.
const waited = (item, seconds) => {
  item.waited = ((item.waited ?? 0) + 1) % seconds;
  return item.waited === 0;
};

// Every second, move everything on the list one step along.
setInterval(() => {
  if (world.moods.qbittorrent === "closed") return; // without it nothing starts, and nothing comes in
  for (const item of world.list) {
    const second = item.other; // the copy that you picked
    if (second && canDownload(world)) {
      second.percent = Math.min(100, second.percent + 2);
      if (second.percent === 100 && second.stage === "moving" && waited(item, 6)) swapIn(item);
      else if (second.percent === 100) second.stage = "moving";
    }
    if (!item.wanted) continue;
    if (item.stage === "looking" && (item.searching || !item.looked)) {
      if (!waited(item, 5)) continue;
      Object.assign(item, { searching: false, looked: minutesAgo(0) });
      if (!item.rare) item.stage = "downloading";
    } else if (item.stage === "downloading" && canDownload(world) && !item.dead) {
      item.percent = Math.min(100, item.percent + 1);
      if (item.percent === 100) item.stage = "moving";
    } else if (item.stage === "moving" && !item.said) {
      if (waited(item, 6)) item.stage = "here";
    }
  }
}, 1000);

// Things that are often wrong on a real PC. The check-up has to find them.
const { radarr, sonarr, prowlarr, jellyfin } = world.setup;
const breaks = {
  login: () => (radarr.login = false),
  link: () => (radarr.links[0].fields.find((box) => box.name === "apiKey").value = "an old key"),
  sizes: () => (radarr.sizes[1].maxSize = 400),
  names: () => (sonarr.names.seriesFolderFormat = "{Series Title}"),
  onedrive: () => (jellyfin.folders[1] = (sonarr.folders = ["C:\\Users\\YOU\\OneDrive\\TV"])[0]),
  library: () => (jellyfin.skipped = [jellyfin.folders.flat().at(-1)]),
  sites: () => (sonarr.sites = []),
  dropped: () => prowlarr.complaints.push({ source: "IndexerNoDefinitionCheck", type: "error", message: "Indexers have no definition and will not work: Example. Please remove and (or) re-add to Prowlarr." }),
  files: () => (world.network.excluded_file_names_enabled = false),
  sleep: () => (world.sleepsAfter = 5), // like a new Windows 11
};

console.log(`Open http://localhost:3000

Now make things go wrong. Type one of these and press Enter:
  vpn off          vpn on
  port off         port on           port forwarding in Proton VPN. Each time you get another one
  kill off         kill on           its kill switch
  p2p off          p2p on            a server that isn't for downloads, and one that is
  auto off         auto on           it starts with your PC
  radarr closed    radarr slow    radarr rubbish    radarr ok
  The other names work too: sonarr, prowlarr, qbittorrent, jellyfin.
  stuck            the last thing you asked for won't go into your library
  dead             nobody has sent a piece of it for three days
  full             your drive is nearly full
  quiet            everything you asked for is in
Then load the page again, and click "Setup":
  break ${Object.keys(breaks).join("    break ")}
  break all
  shows            your only search site has no movies
  site             you add one in Prowlarr that has movies and shows
  older            there's a newer qBittorrent and Jellyfin
And to see what somebody sees the first time, or when you've made a new version:
  forget           your app doesn't know the five yet
                   (for Jellyfin, the name is practice and the password is popcorn)
  key              you click the round arrow in qBittorrent, and now it has a key
  empty            the five aren't on this PC either
  new version
Stop with Ctrl+C.`);

const commands = {
  vpn: (state) => (world.vpn = state !== "off"),
  port: (state) => (world.proton.port = state === "off" ? null : 30_000 + Math.floor(Math.random() * 30_000)),
  kill: (state) => (world.proton.killSwitch = state !== "off"),
  p2p: (state) => (world.proton.p2p = state !== "off"),
  auto: (state) => (world.proton.comesBack = state !== "off"),
  stuck: () => Object.assign(world.list.at(-1) ?? {}, {
    stage: "moving",
    percent: 100,
    said: "No files found are eligible for import in C:\\data\\downloads",
  }),
  dead: () => Object.assign(world.list.at(-1) ?? {}, { stage: "downloading", percent: 40, dead: true, said: undefined }),
  full: () => (world.freeSpace = 5 * 1024 ** 3),
  quiet: () => world.list.filter(({ stage }) => stage !== "here").forEach((item) => Object.assign(item, { wanted: true, searching: false, dead: false, said: undefined, stage: "moving", percent: 100 })),
  // These two only break when you ask for them by name.
  break: (what) => (what === "all" ? Object.keys(breaks).filter((one) => !["dropped", "files"].includes(one)) : [what]).forEach((one) => breaks[one]?.()),
  shows: () => {
    const { prowlarr, radarr, sonarr } = world.setup; // "empty" makes new ones, so look now
    const site = { id: 1, name: "Pretend site", enable: true, enableAutomaticSearch: true, capabilities: { categories: [{ id: 5000 }] } };
    [prowlarr.sites, sonarr.sites, radarr.sites] = [[site], [site], []];
    prowlarr.refused = { radarr: "No Results in configured categories." };
  },
  site: () => {
    const { prowlarr, radarr, sonarr } = world.setup;
    const site = { id: 1, name: "Pretend site", enable: true, enableAutomaticSearch: true, capabilities: { categories: [{ id: 2000 }, { id: 5000 }] } };
    prowlarr.sites = sonarr.sites = radarr.sites = [site];
  },
  older: () => (world.versions = { qbittorrent: { mine: "5.3.1", all: ["5.3.2", "5.3.1"] }, jellyfin: { mine: "12.3.0", all: ["12.4", "12.3"] } }),
  forget: () => {
    world.setup.qbittorrent.keys = 0; // like most people's: nobody made a key in there yet
    return startOurs([]);
  },
  key: () => (world.setup.qbittorrent.keys = 1),
  empty: () => {
    emptyPC(world);
    world.secondsEach = 1.5; // so you can see it go down the list
    return startOurs([]);
  },
  new: async () => {
    const { version } = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
    const [big, small] = version.split(".");
    releases = `data:application/json,{"tag_name":"v${big}.${Number(small) + 1}.0"}`; // what GitHub would say: one higher than yours
    return startOurs(apps);
  },
};

// What may come behind a word. The words that aren't in here stand alone, like stuck and forget.
const behind = {
  ...Object.fromEntries(apps.map(({ type }) => [type, ["closed", "slow", "rubbish", "starting", "newkey", "ok"]])),
  vpn: ["off", "on"],
  port: ["off", "on"],
  kill: ["off", "on"],
  p2p: ["off", "on"],
  auto: ["off", "on"],
  break: [...Object.keys(breaks), "all"],
  new: ["version"],
};

// One line at a time. "forget" needs a moment, because the page has to close and open again.
for await (const line of createInterface({ input: process.stdin })) {
  const [first, second, third] = line.trim().toLowerCase().split(/\s+/);
  if (!first) continue;
  const isKnown = behind[first] ? behind[first].includes(second) : commands[first] && !second;
  if (!isKnown || third) {
    console.log(`I don't know "${line.trim()}". Is it in the list above?`);
    continue;
  }
  if (commands[first]) await commands[first](second);
  else world.moods[first] = second === "ok" ? undefined : second;
  console.log(`OK, ${line.trim()}`);
}
