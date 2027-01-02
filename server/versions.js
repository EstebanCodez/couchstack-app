// Radarr, Sonarr and Prowlarr get their newest version by themselves. qBittorrent and Jellyfin don't, and old ones can have holes that
// strangers know about. So this looks if there's a newer one, and gets it when you press the button.
import { setTimeout as wait } from "node:timers/promises";
import { ask, isAwake, isOnThisPC, Problem } from "./apps.js";
import { until } from "./wait.js";

// The first number of the ones we tried Couchstack with. A 6 or a 13 can work in another way, so those have to wait until we did.
const tried = { qbittorrent: 5, jellyfin: 12 };
const aDay = 24 * 60 * 60_000;
const lists = new Map(); // every version that Windows can get. Asked once a day

// Gives back the newest one when you don't have it, or null. isBig: yours starts with another number.
export async function findNewer(stack, type) {
  const { pc, box } = stack;
  if (!isOnThisPC(stack[type]) || (box && type === "qbittorrent")) return null;
  const mine = await pc.versionOf(type).catch(() => null);
  const all = mine && (await listOf(pc, type));
  const version = all?.find((one) => majorOf(one) === tried[type]); // the newest is on top
  if (!version || rank(version).localeCompare(rank(mine), "en", { numeric: true }) <= 0) return null;
  return { version, isBig: majorOf(mine) !== tried[type] };
}

// Can't Windows say it, or does it take too long? Then we don't know, and we try again the next time.
async function listOf(pc, type) {
  const old = lists.get(type);
  if (old?.pc === pc && Date.now() - old.at < aDay) return old.all;
  const all = await Promise.race([pc.allVersions(type).catch(() => null), wait(15_000, null, { ref: false })]);
  if (all?.length) lists.set(type, { pc, all, at: Date.now() });
  return all;
}

const majorOf = (version) => Number(version.split(".")[0]);
const rank = (version) => [...version.split("."), 0, 0, 0].slice(0, 4).join("."); // 12.4 and 12.4.0 are the same one

export async function update(stack, type) {
  const found = await findNewer(stack, type);
  if (found && !found.isBig) await how[type](stack, () => stack.pc.update(type, found.version));
}

const how = {
  // While it's open, Windows says that it worked, and the old one stays. So it closes first. Whatever happens, it opens again.
  async qbittorrent({ qbittorrent, pc }, getIt) {
    await ask(qbittorrent, "/api/v2/app/shutdown", { method: "POST" });
    const isClosed = async () => !(await pc.isOpen("qbittorrent"));
    if (!(await until(isClosed, 60))) throw new Problem("qBittorrent doesn't close. In qBittorrent, click File, then Exit. Open it again, and then try again here.", 400);
    try {
      await getIt();
    } finally {
      await pc.open("qbittorrent");
      await until(() => isAwake(qbittorrent), 60);
    }
  },

  // This one stops and starts by itself. But whoever is watching doesn't know that. While it starts, it shows a page that says so,
  // and then it's gone again for a second. So wait until it tells who it is.
  async jellyfin({ jellyfin }, getIt) {
    const screens = await ask(jellyfin, "/Sessions");
    if (screens.some((one) => one.NowPlayingItem)) throw new Problem("Somebody is watching something right now. Try again when they're done.", 400);
    await getIt();
    const isBack = () => ask(jellyfin, "/System/Info").then(() => true, () => false);
    if (!(await until(isBack, 300))) throw new Problem("Jellyfin is still starting. After an update that can take a while.", 502);
  },
};

// Nobody opens Setup to see if there's something new. So Windows tells you, one time for each version.
export function makeNews({ stack, updates, save, tell }) {
  return async function lookForVersions() {
    for (const type of Object.keys(tried)) {
      const found = stack[type] && (await findNewer(stack, type));
      if (!found || updates.told?.[type] === found.version) continue;
      updates.told = { ...updates.told, [type]: found.version };
      await save();
      tell(`${stack[type].name} ${found.version} is out`, "You can get it under Setup.", { isQuiet: true });
    }
  };
}
