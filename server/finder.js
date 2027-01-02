// Finds your apps, for the screen you see the first time.
// It reads four small files and knocks on this PC's own doors. It never looks around on your Wi-Fi.
import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir, networkInterfaces } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { getKey } from "../setup/jellyfin.js";
import { ask, isOnThisPC, Problem } from "./apps.js";
import { helpFor, refusals } from "./keyhelp.js";

const run = (program, words) => promisify(execFile)(program, words, { windowsHide: true }); // no black window
const quick = { seconds: 4 }; // an app that's awake answers much faster than that

// For each app: the doors it usually has, a question only this app can answer, and how you know it's really the one.
// qBittorrent has a second door, for when it lives in a VPN box.
// isReal is for the two that other programs look like. It asks something without a key, before one of them gets your password.
const five = {
  radarr: {
    name: "Radarr",
    doors: [7878],
    question: "/api/v3/system/status",
    isIt: (it) => it.appName === "Radarr",
  },
  sonarr: {
    name: "Sonarr",
    doors: [8989],
    question: "/api/v3/system/status",
    isIt: (it) => it.appName === "Sonarr",
  },
  prowlarr: {
    name: "Prowlarr",
    doors: [9696],
    question: "/api/v1/system/status",
    isIt: (it) => it.appName === "Prowlarr",
  },
  qbittorrent: {
    name: "qBittorrent",
    doors: [8080, 8081],
    question: "/api/v2/app/buildInfo",
    isIt: (it) => it.libtorrent,
    // Kodi and SABnzbd can be at this door too, and they say no to every stranger. The real one tells everybody that something
    // doesn't exist.
    isReal: (app) => ask(app, "/api/v2/nothing", quick).then(() => false, ({ what }) => what === "no"),
  },
  jellyfin: {
    name: "Jellyfin",
    doors: [8096],
    question: "/System/Info",
    isIt: (it) => it.ProductName === "Jellyfin Server",
    // Emby has the same door, and looks a lot like it.
    isReal: async (app) => (await ask(app, "/System/Info/Public", quick)).ProductName === "Jellyfin Server",
  },
};

// What your PC knows. The tests use a pretend one.
export const thisPC = {
  doorsOf: (type) => five[type].doors,

  // Four of them keep their door number and their key in a file. Null when it isn't there.
  async readConfig(name) {
    const { ProgramData, APPDATA } = process.env; // only Windows has these two. On Linux and Mac it's all in .config
    const folder = (name === "qBittorrent" ? APPDATA : ProgramData) ?? path.join(homedir(), ".config");
    const file = name !== "qBittorrent" ? "config.xml" : APPDATA ? "qBittorrent.ini" : "qBittorrent.conf";
    return readFile(path.join(folder, name, file), "utf8").catch(() => null);
  },

  // After how many minutes does this PC fall asleep by itself, while it's plugged in? 0 means never. Windows only.
  async sleepsAfter() {
    if (process.platform !== "win32") return 0;
    const { stdout } = await run("powercfg", ["/query", "SCHEME_CURRENT", "SUB_SLEEP", "STANDBYIDLE"]);
    const numbers = stdout.match(/0x[0-9a-f]{8}/gi) ?? [];
    return Number(numbers.at(-2) ?? 0) / 60; // the last two are in seconds: plugged in, and on its battery
  },
  async stayAwake() {
    await run("powercfg", ["/change", "standby-timeout-ac", "0"]);
    await run("powercfg", ["/change", "hibernate-timeout-ac", "0"]).catch(() => {}); // a deeper sleep, and some PCs don't have that one
  },

  // The network cards that are connected right now. Only on Windows, because there they have the same names in qBittorrent.
  cardsUp: () => (process.platform === "win32" ? Object.keys(networkInterfaces()) : null),

  // Jellyfin skips a folder that's empty, so this one gets a small file.
  async makeFolder(folder) {
    await mkdir(folder, { recursive: true });
    await writeFile(path.join(folder, ".ready"), "");
  },
};

// Look for all five. What works is saved right away.
export async function findApps(stack, save, pc) {
  const best = await Promise.all(Object.keys(five).map((type) => findApp(type, stack[type], pc)));
  for (const { app, state, isNew } of best) {
    if (state === "found" && isNew) await save(app);
  }
  // Is it on this PC, or on another one? Then the page doesn't offer to install it.
  return best.map((one) => ({ ...describe(one), isHere: !isOnThisPC(one.app) || Boolean(pc.has?.(one.app.type)) }));
}

// We can know three things about an app: what you told us before, what its own file says, and where it usually is.
// Try all of them, and keep the one that got furthest. Do we have an address from you? Then only that one counts.
// Otherwise a practice Radarr that's off would turn into your real one.
const furthest = ["found", "key", "new", "slow", "closed", "strange", "missing"];
const isSame = (one, other) => plain(one) === plain(other);
const plain = (app) => app?.address.replace("//localhost", "//127.0.0.1"); // two names for this PC

async function findApp(type, saved, pc) {
  const { name } = five[type];
  const text = await pc.readConfig(name);
  const file = text && (type === "qbittorrent" ? readIni(text) : readXml(text));
  const guesses = [
    saved,
    file && { type, name, address: file.address, key: file.key },
    ...pc.doorsOf(type).map((door) => ({ type, name, address: `http://127.0.0.1:${door}`, key: "" })),
  ].filter((app) => app && (!saved || isSame(app, saved)));

  // Nobody there, and no key either? Then that was only a guess. But is there a file from qBittorrent? Then it's on this PC.
  const isGuess = (app) => !app.key && !(type === "qbittorrent" && isSame(app, file));
  const tries = await Promise.all(guesses.map(async (app) => {
    const state = await tryOut(app);
    return { app, isNew: app !== saved, state: state === "closed" && isGuess(app) ? "missing" : state };
  }));
  const best = tries.sort((a, b) => furthest.indexOf(a.state) - furthest.indexOf(b.state))[0];
  // Your qBittorrent can live in a VPN box. That one has another door, and then this file is about another one.
  return { ...best, file: isSame(best.app, file) ? file : null };
}

// <Port>7878</Port> gives you 7878.
const pick = (file, name) => file.match(new RegExp(`<${name}>([^<]*)</${name}>`))?.[1].trim() ?? "";

// Radarr, Sonarr and Prowlarr. Some people give an app a longer address, like http://localhost:7878/radarr. That last part
// is its URL Base.
function readXml(file) {
  const words = pick(file, "UrlBase").split("/").filter(Boolean); // usually there are none
  return { address: [`http://127.0.0.1:${pick(file, "Port")}`, ...words].join("/"), key: pick(file, "ApiKey") };
}

// qBittorrent. Since version 5.3, the lines about its web page are together below [WebUI], like Port=8080. Before that they were
// in with all the others, like WebUI\Port=8080. Is there no line for its port? Then it's 8080.
function readIni(file) {
  const part = file.split(/^(?=\[)/m).find((one) => one.startsWith("[WebUI]"));
  const [lines, before] = part ? [part, ""] : [file, "WebUI\\\\"];
  const read = (name) => lines.match(new RegExp(`^${before}${name}=(.*)$`, "m"))?.[1] ?? "";
  return { address: `http://127.0.0.1:${read("Port") || 8080}`, key: read("APIKey"), isOn: read("Enabled") === "true" };
}

// Ask one app who it is. Gives back one word, and never crashes.
async function tryOut(app) {
  const { question, isIt, isReal } = five[app.type];
  try {
    const it = await ask(app, question, quick);
    if (!isIt(it)) return "strange";
    return it.StartupWizardCompleted === false ? "new" : "found"; // a Jellyfin that nobody set up answers without a key
  } catch (problem) {
    if (problem.what === "key" && isReal && !(await isReal({ ...app, key: "" }).catch(() => false))) return "strange";
    return furthest.includes(problem.what) ? problem.what : "strange";
  }
}

// What the page gets to know. The key isn't in it.
function describe({ app, state, file }) {
  return { type: app.type, name: app.name, address: app.address, state, ...helpFor(app, state, file) };
}

// You filled in a key, or the name and password that you use in Jellyfin. Try it, and only save what works.
export async function connectApp({ type, address, key = "", user, password }, save) {
  const { name } = five[type];
  const signsIn = type === "jellyfin" && user !== undefined; // no other app ever gets your password
  key = key.trim();
  if (!signsIn && !/^[\w-]+$/.test(key)) throw new Problem("That's not a key. It's one long word of letters and numbers.", 400);
  if (signsIn && !user.trim()) throw new Problem(`Enter your ${name} name first.`, 400);

  // People copy whatever is in the address bar. The app lives at the start of that, or one or two words further.
  const { origin, pathname } = readAddress(address);
  const [, first, second] = pathname.split("/");
  const places = [origin, first && `${origin}/${first}`, second && `${origin}/${first}/${second}`];
  const tries = [];
  for (const place of places.filter(Boolean)) {
    const app = { type, name, address: place, key };
    let state = await tryOut(app);
    if (state === "key" && signsIn) {
      app.key = await getKey(app, { name: user.trim(), password });
      state = await tryOut(app);
    }
    if (state === "found") {
      await save(app);
      return describe({ app, state });
    }
    tries.push(state);
  }
  const state = furthest.find((one) => tries.includes(one));
  throw new Problem(refusals[state].replaceAll("APP", name), 400);
}

function readAddress(text) {
  const address = text.trim();
  try {
    return new URL(/^https?:\/\//i.test(address) ? address : `http://${address}`);
  } catch {
    throw new Problem("That's not an address. It looks like http://localhost:7878", 400);
  }
}
