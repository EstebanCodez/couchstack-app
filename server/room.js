// Will it fit on the drive?
import { ask, Problem } from "./apps.js";
import { mostPerMinute, picksGiants } from "./limits.js";
import { pickProfile } from "./radarr.js";

const MB = 1024 ** 2;
const GB = 1024 ** 3;
const biggest = 42 * MB; // what one minute can take, with the size limits from the guide
const keepFree = 20 * GB; // Windows needs some room too
export const enough = keepFree + 5 * GB; // that, and one movie. With less than this, the drive is nearly full

// item is a movie or a show, the way Radarr or Sonarr writes it down. minutes is how long everything plays together.
// Doesn't its folder say how much is free? Then we can't say no.
export async function checkRoom(app, item, minutes) {
  if (!minutes) return; // nothing to add up, like a season that has no episodes yet
  const folders = await ask(app, "/api/v3/rootfolder");
  const folder = folders.find((one) => one.path === item.rootFolderPath);
  await checkGiants(app, item, minutes, folder?.freeSpace);
  const needs = minutes * biggest;
  if (needs + keepFree > folder?.freeSpace) throw tooFull(app, folder, needs, folders);
}

// Here you know how big it is, because you picked it yourself.
export async function checkSize(app, item, bytes) {
  const folders = await ask(app, "/api/v3/rootfolder");
  const folder = folders.find((one) => one.path === item.rootFolderPath);
  if (bytes + keepFree > folder?.freeSpace) throw tooFull(app, folder, bytes, folders);
}

// The sum in here uses the same round numbers that you read. Or else it says 5 and 20 and 22, and that you're 2 short.
function tooFull(app, folder, needs, folders) {
  const kept = `${inGB(keepFree)} GB free${/^c:/i.test(folder.path) ? " for Windows" : ""}`;
  const what = app.type === "radarr" ? "this movie" : "these episodes";
  const short = inGB(needs) + inGB(keepFree) - Math.floor(folder.freeSpace / GB);
  const help = isFull(app, folder, folders) ? ' On your PC, "Setup" shows you how.' : "";
  return new Problem(`${howFull(folder)} Couchstack keeps ${kept}, and ${what} can take ${inGB(needs)} GB. Free up ${short} GB first.${help}`, 400);
}

const inGB = (bytes) => Math.ceil(bytes / GB);

// "Your C: drive is nearly full: 22 GB left." Is there no letter in front, like in a container? Then it names the folder.
export function howFull({ path, freeSpace }) {
  const drive = /^[a-z]:/i.test(path) ? `Your ${path[0].toUpperCase()}: drive` : `The drive with ${path}`;
  return `${drive} ${freeSpace < enough ? "is nearly full:" : "has"} ${Math.floor(freeSpace / GB)} GB left.`;
}

// Does the check-up need a card about this folder? A new movie goes to the one with the most room, so for Radarr only that one
// counts. A show stays in its own, so that one needs room itself. Some folders don't say how much is free, and then it's fine.
export const isFull = (app, folder, all) =>
  folder.freeSpace < enough && (app.type === "sonarr" || !all.some((one) => one.freeSpace > folder.freeSpace));

// With the limits from the guide, a minute never takes more than that. Does its profile let in more? Then it can be a giant file.
async function checkGiants(app, item, minutes, free) {
  const profiles = await ask(app, "/api/v3/qualityprofile");
  const profile = profiles.find((one) => one.id === item.qualityProfileId);
  const needs = minutes * (await mostPerMinute(app, profile)) * MB;
  if (needs <= minutes * biggest || needs + keepFree <= free) return;
  const noLimits = await picksGiants(app);
  if (free === undefined && !noLimits) return; // nobody knows how much is free. With limits on, that's fine

  const left = free === undefined ? "" : ` Your drive has ${Math.floor(free / GB)} GB left, and Couchstack keeps ${inGB(keepFree)} GB free, so a file like that won't fit.`;
  const help = noLimits ? 'On your PC, open "Setup" and press Set limits.' : await fixProfile(app, profile);
  throw new Problem(`${app.name} may pick giant files for this, up to ${inGB(needs)} GB.${left} ${help} Then try again.`, 400);
}

// The limits are on, so it's because of the profile this one has. Is there a better one? Then changing it is the least work.
async function fixProfile(app, { id, name }) {
  const best = await pickProfile(app);
  const why = `Its quality profile, ${name}, lets them in. In ${app.name},`;
  if (best.id === id) return `${why} open Settings > Profiles and click ${name}. Uncheck everything that doesn't say 1080p, and everything that says Remux. Click Save.`;
  return `${why} open this ${app.type === "radarr" ? "movie" : "show"} and click Edit. At Quality Profile, pick ${best.name}, and click Save.`;
}
