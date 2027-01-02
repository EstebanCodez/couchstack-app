// Everything the page shows under the search box: the lights, the red notes and what you asked for.
import { setTimeout as wait } from "node:timers/promises";
import { isAwake, wakeUp } from "./apps.js";
import { findPages } from "./jellyfin.js";
import { checkVpn, readDownloads } from "./qbittorrent.js";
import { listMovies } from "./radarr.js";
import { listShows } from "./sonarr.js";
import { vpnLight } from "./vpnbox.js";

const most = 20;
const twoWeeks = 14 * 24 * 60 * 60 * 1000;
export const isIn = ({ state, second }) => state === "ready" && !second;
const isMoving = ({ state, second, percent }) => percent !== undefined || state === "searching" || Boolean(second);

// When did something last happen to it? You asked for it, it found one, or it came in.
const lastNews = ({ asked, found, came }) => Math.max(...[asked, found, came].map((time) => new Date(time ?? 0)));

export async function readStatus(stack, host) {
  const { radarr, sonarr, qbittorrent, jellyfin } = stack;
  const [lights, downloads] = await Promise.all([readLights(stack), qbittorrent ? readDownloads(qbittorrent) : "not connected"]);
  const isOn = (app) => lights.find((light) => light.name === app?.name)?.state === "on";

  // Only ask who's awake. One app that hangs would keep you waiting for all the others.
  const paused = lights.some((light) => light.paused);
  const isBlocked = lights.some((light) => light.note?.todo); // your VPN is on a server that can block downloads
  if (downloads instanceof Map && paused) startOver(downloads);
  const how = { downloads: downloads instanceof Map && isBlocked ? blocked(downloads) : downloads, paused };
  const [movies, shows, { value: full = [] }] = await Promise.allSettled([
    isOn(radarr) ? listMovies(radarr, how) : [],
    isOn(sonarr) ? listShows(sonarr, how) : [],
    stack.folderNotes([radarr, sonarr].filter(isOn)),
  ]);
  const answers = [movies, shows];
  const asked = answers
    .flatMap((answer) => answer.value ?? [])
    .map((item) => stack.lookAtPick(item, how))
    .filter((item) => !isIn(item) || Date.now() - new Date(item.came ?? item.asked) < twoWeeks)
    .sort((a, b) => isIn(a) - isIn(b) || lastNews(b) - lastNews(a)); // what's coming in goes first, and of those what happened last

  // Awake, and still no list? Nearly always the key. The app's light is green then, so say it in a note.
  const refused = [radarr, sonarr].flatMap((app, i) => {
    const { status, reason } = answers[i];
    if (status !== "rejected") return [];
    return [{ title: `Can't load your downloads from ${app.name}`, words: reason.message }];
  });

  const first = asked.filter((item) => !isIn(item)).sort((a, b) => isMoving(b) - isMoving(a)).slice(0, most); // twenty others that wait can't push out a download
  const cameIn = asked.filter(isIn).slice(0, most); // and not what came in either
  const shown = asked.filter((item) => first.includes(item) || cameIn.includes(item));
  const ready = shown.filter((item) => item.state === "ready");
  const lost = ready.length && isOn(jellyfin) ? await addLinks(ready, stack, host) : [];

  return {
    lights: lights.map(({ name, state }) => ({ name, state })),
    notes: [...lights.map((light) => light.note).filter(Boolean), ...refused, ...full, ...lost],
    asked: shown.map((item) => ({ ...item, title: titleOf(item, shown) })),
    more: asked.filter((item) => !shown.includes(item) && !isIn(item)).length, // what you have is on the Library page
  };
}

// Waiting for your VPN isn't being stuck. So that clock starts when your VPN is back.
function startOver(downloads) {
  for (const one of downloads.values()) if (one.state !== "gone") one.since = Date.now() / 1000;
}

// On that server others can't reach you. So nobody can say that nobody is sharing it.
const isQuiet = ({ state, since }) => ["stalledDL", "metaDL"].includes(state) && Date.now() / 1000 - since > 120;
const blocked = (downloads) => new Map([...downloads].map(([id, one]) => [id, isQuiet(one) ? { ...one, state: "blocked" } : one]));

// The old movie and its remake have the same name. Are both on the page? Then the year says which is which.
const titleOf = ({ title, year }, shown) =>
  year && shown.filter((one) => one.title === title).length > 1 ? `${title} (${year})` : title;

// One light for each app, and one for the VPN.
async function readLights({ list, qbittorrent, box, pc }) {
  // All at the same moment. One after the other, five closed apps would take ten seconds.
  const [lights, vpn] = await Promise.all([
    Promise.all(list.filter((app) => app.type !== "gluetun").map(lightFor)),
    qbittorrent && !box ? checkVpn(qbittorrent, pc) : null,
  ]);
  if (!box || !qbittorrent) return vpn ? [...lights, vpn] : lights;

  // In a VPN box, qBittorrent isn't something you open. The VPN's own note says what's going on.
  const tenant = lights.find((light) => light.name === qbittorrent.name);
  delete tenant.note;
  const seen = box.light(); // up to a minute old. So when qBittorrent doesn't answer, a green one doesn't count
  return [...lights, tenant.state === "on" || seen.state === "off" ? seen : vpnLight({})];
}

// What you miss while it's closed.
const without = {
  radarr: "you can't add movies",
  sonarr: "you can't add shows",
  prowlarr: "nothing new gets found",
  qbittorrent: "nothing downloads",
  jellyfin: "you can't watch",
};

async function lightFor(app) {
  if (await isAwake(app)) return { name: app.name, state: "on" };
  const words = `Until it does, ${without[app.type]}. ${wakeUp(app)}`;
  return { name: app.name, state: "off", note: { title: `${app.name} doesn't answer`, words } };
}

// Gives back what went wrong, as a list of notes. No link then, but "Ready." is still true.
async function addLinks(items, stack, host) {
  try {
    const { pages, since } = await pagesOf(stack, host);
    if (!pages) return []; // it's still busy, and we have no old list
    for (const item of items) {
      item.link = pages.get(`${item.kind} ${item.number}`) ?? pages.get(`${item.kind} ${item.folder}`);
      const isOld = since < new Date(item.came ?? 0) && minutesSince(item.came) > 60; // that list can't tell if Jellyfin has it
      if (!item.link && !item.second && !isOld) Object.assign(item, { words: whyNot(item), state: "unseen" });
    }
    return [];
  } catch (problem) {
    return [{ title: "Can't check Jellyfin", words: problem.message }];
  }
}

// A big library can take Jellyfin a while. The rest of your page doesn't wait for that, so until then the last list is good enough.
async function pagesOf(stack, host) {
  const { jellyfin } = stack;
  const all = (stack.pages ??= {}); // on your phone the links are different
  if (all[host]?.jellyfin !== jellyfin) all[host] = { jellyfin }; // another key or address? Then start over
  const mine = all[host];
  if (!mine.asking) {
    const since = Date.now();
    mine.asking = findPages(jellyfin, host)
      .then((pages) => Object.assign(mine, { pages, since, problem: null }), (problem) => Object.assign(mine, { problem }))
      .finally(() => (mine.asking = null));
  }
  await Promise.race([mine.asking, wait(3000, null, { ref: false })]);
  if (mine.problem) throw mine.problem;
  return mine;
}

const minutesSince = (time) => (Date.now() - new Date(time ?? 0)) / 60_000;

// Something new can take Jellyfin a while. After an hour there's something else going on.
function whyNot({ came, kind }) {
  if (minutesSince(came) < 60) return "It's here, but Jellyfin hasn't found it yet.";
  const app = kind === "movie" ? "Radarr" : "Sonarr";
  return `Downloaded, but Jellyfin doesn't show it. On your PC, click Tell Jellyfin and give it a few minutes. If you deleted it yourself, delete it in ${app} too, or it can download again.`;
}
