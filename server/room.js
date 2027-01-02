// Will it fit on the drive?
import { ask, Problem } from "./apps.js";
import { mostPerMinute, picksGiants } from "./limits.js";
import { goodFolders, pickProfile } from "./radarr.js";

const MB = 1024 ** 2;
const GB = 1024 ** 3;
const biggest = 42 * MB; // what one minute can take, with the size limits from the guide
const keepFree = 20 * GB; // Windows needs some room too
export const enough = keepFree + 5 * GB; // that, and one movie. With less than this, the drive is nearly full

// item is a movie or a show, the way Radarr or Sonarr writes it down. minutes is how long everything plays together.
// Doesn't its folder say how much is free? Then we can't say no. isMany: did you pick more than one season?
export async function checkRoom(app, item, minutes, isMany) {
  if (!minutes) return; // nothing to add up, like a season that has no episodes yet
  const folders = await ask(app, "/api/v3/rootfolder");
  const folder = folders.find((one) => one.path === item.rootFolderPath);
  await checkGiants(app, item, minutes, folder?.freeSpace);
  const needs = minutes * biggest;
  if (needs + keepFree > folder?.freeSpace) throw tooFull(app, folder, needs, folders, isMany);
  await checkDownloads(app, needs);
}

// Here you know how big it is, because you picked it yourself.
export async function checkSize(app, item, bytes) {
  const folders = await ask(app, "/api/v3/rootfolder");
  const folder = folders.find((one) => one.path === item.rootFolderPath);
  if (bytes + keepFree > folder?.freeSpace) throw tooFull(app, folder, bytes, folders);
  await checkDownloads(app, bytes);
}

// It lands in qBittorrent first, and that can be on another drive than your movies. Doesn't qBittorrent say how much is free there?
// Then we can't say no.
async function checkDownloads(app, needs) {
  if (!app.qbittorrent) return;
  const { server_state: now } = await ask(app.qbittorrent, "/api/v2/sync/maindata?rid=0", { seconds: 4 }).catch(() => ({}));
  const free = now?.free_space_on_disk;
  if (!(needs + keepFree > free)) return;
  const short = inGB(needs) + inGB(keepFree) - Math.floor(free / GB);
  throw new Problem(`The drive that qBittorrent downloads to has ${Math.floor(free / GB)} GB left. Free up ${short} GB there to fit ${nameOf(app)}.`, 400);
}
const nameOf = (app) => (app.type === "radarr" ? "this movie" : "these episodes");

// It rounds the way you read it: up for what a movie takes, down for what's left. So free up that much, and it fits.
function tooFull(app, folder, needs, folders, isMany) {
  const kept = folder.freeSpace < enough ? "" : ` and keep ${inGB(keepFree)} GB free`;
  const short = inGB(needs) + inGB(keepFree) - Math.floor(folder.freeSpace / GB);
  const help = isFull(app, folder, folders) ? " On your PC, open Setup to see how." : "";
  const less = isMany && folder.freeSpace >= enough ? " Or pick fewer seasons." : ""; // nearly full? Then one season doesn't fit either
  return new Problem(`${howFull(folder)} Free up ${short} GB to fit ${nameOf(app)}${kept}.${help}${less}`, 400);
}

const inGB = (bytes) => Math.ceil(bytes / GB);

// "Your C: drive is nearly full: 22 GB left." Is there no letter in front, like in a container? Then it names the folder.
export function howFull({ path, freeSpace }) {
  const drive = /^[a-z]:/i.test(path) ? `Your ${path[0].toUpperCase()}: drive` : `The drive with ${path}`;
  return `${drive} ${freeSpace < enough ? "is nearly full:" : "has"} ${Math.floor(freeSpace / GB)} GB left.`;
}

// Does the check-up need a card about this folder? A new movie goes to the one with the most room, so for Radarr only that one
// counts. A show stays in its own, so that one needs room itself. Some folders don't say how much is free, and then it's fine.
export function isFull(app, folder, all) {
  const isNext = (good) => good.includes(folder) && !good.some((one) => one.freeSpace > folder.freeSpace);
  return folder.freeSpace < enough && (app.type === "sonarr" || isNext(goodFolders(all)));
}

// With the limits from the guide, a minute never takes more than that. Does its profile let in more? Then it can be a giant file.
async function checkGiants(app, item, minutes, free) {
  const profiles = await ask(app, "/api/v3/qualityprofile");
  const profile = profiles.find((one) => one.id === item.qualityProfileId);
  const needs = minutes * (await mostPerMinute(app, profile)) * MB;
  if (needs <= minutes * biggest || needs + keepFree <= free) return;
  const noLimits = await picksGiants(app);
  if (free === undefined && !noLimits) return; // nobody knows how much is free. With limits on, that's fine

  const left = free === undefined ? "" : ", and that would fill your drive";
  const help = noLimits ? "On your PC, open Setup and click Set limits." : await fixProfile(app, profile);
  throw new Problem(`${app.name} may download up to ${inGB(needs)} GB for this${left}. ${help} Then try again.`, 400);
}

// The limits are on, so it's because of the profile this one has. Is there a better one? Then changing it is the least work.
async function fixProfile(app, { id, name }) {
  const best = await pickProfile(app);
  const why = `The quality profile ${name} allows that. In ${app.name},`;
  if (best.id === id) return `${why} open Settings > Profiles and click ${name}. Uncheck everything that doesn't say 1080p, and everything that says Remux. Click Save.`;
  return `${why} open this ${app.type === "radarr" ? "movie" : "show"} and click Edit. At Quality Profile, pick ${best.name}, and click Save.`;
}
