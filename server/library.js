// Your library: what you have, how big it is, and how to get rid of it again.
import { setTimeout as wait } from "node:timers/promises";
import { ask, Problem } from "./apps.js";
import { findPages, folderName, lookNow } from "./jellyfin.js";
import { posterOf } from "./radarr.js";
import { inBytes } from "./words.js";

// Radarr and Sonarr do the same work, with other words for it.
const kinds = {
  film: { type: "radarr", list: "movie", exclude: "addImportExclusion", number: "tmdbId", history: "history/movie", files: "moviefile", id: "movieId", ids: "movieIds", fileIds: "movieFileIds" },
  show: { type: "sonarr", list: "series", exclude: "addImportListExclusion", number: "tvdbId", history: "history/series", files: "episodefile", id: "seriesId", ids: "seriesIds", fileIds: "episodeFileIds" },
};

// What we started to throw away, and couldn't finish: "film 653" gives you how big it was. Its files are gone already, but it still
// takes room in qBittorrent. So it stays on the page until you've pressed Remove again.
const unfinished = new Map();
// Did you ask for it again in the meantime? Then somebody looks for it, and it starts from nothing.
const sizeOf = (kind, item, bytes) => bytes || (!item.monitored && unfinished.get(`${kind} ${item[kinds[kind].number]}`)) || 0;

// Everything that's on your drive. Something you asked for that isn't here yet stays on the Search page.
export async function readLibrary(stack, host) {
  const { radarr, sonarr, jellyfin } = stack;
  const [films, shows, pages] = await Promise.allSettled([
    radarr ? ask(radarr, "/api/v3/movie") : [],
    sonarr ? ask(sonarr, "/api/v3/series") : [],
    jellyfin ? findPages(jellyfin, host) : null,
  ]);
  const items = [
    ...(films.value ?? []).map((film) => describe("film", film, film.movieFile)),
    ...(shows.value ?? []).map((show) => describe("show", show, show.statistics)),
  ].filter((item) => item.bytes > 0);
  if (pages.value) {
    for (const item of items) item.link = pages.value.get(`${item.kind} ${item.number}`) ?? pages.value.get(`${item.kind} ${item.folder}`) ?? null;
  }
  const without = { films: "your films aren't on this page", shows: "your shows aren't on this page", pages: "there's no button to watch" };
  const notes = Object.entries({ films, shows, pages })
    .filter(([, answer]) => answer.reason)
    .map(([what, answer]) => ({ title: `Right now, ${without[what]}`, words: answer.reason.message }));
  return { items, notes, knowsApps: Boolean(radarr || sonarr), size: inBytes(items.reduce((sum, item) => sum + item.bytes, 0)) };
}

// about is what Radarr says about the file, or what Sonarr says about all of them together. Nothing here yet? Then it's empty.
function describe(kind, item, about) {
  const { size, sizeOnDisk, dateAdded, episodeFileCount } = about ?? {};
  const bytes = sizeOf(kind, item, size ?? sizeOnDisk ?? 0);
  return {
    kind,
    number: item[kinds[kind].number],
    title: item.title,
    year: item.year || null,
    folder: folderName(item.path),
    poster: posterOf(item),
    came: dateAdded ?? item.added,
    bytes,
    size: inBytes(bytes),
    episodes: episodeFileCount || undefined,
  };
}

// You clicked one. How good is the picture, and are you still sharing it with others?
export async function lookInside(stack, kind, number) {
  const mine = await find(stack, kind, number);
  const [files, found] = await Promise.all([filesOf(mine), findTorrents(stack, mine).catch(() => null)]);
  const torrents = found?.torrents;
  const sharpness = files.map((file) => file.quality?.quality?.resolution).filter(Boolean);
  const quality = [...new Set(sharpness)].sort((a, b) => b - a).map((lines) => (lines >= 2160 ? "4K" : `${lines}p`));
  return {
    quality: new Intl.ListFormat("en").format(quality),
    seeding: torrents?.length ? torrents.some(isSeeding) : null, // null: we can't tell, or there's no download anymore
  };
}

// Throws it away: the files, the download in qBittorrent, and its place on the list. All three, or else it downloads again,
// or you don't get the space back.
export async function remove(stack, kind, number) {
  const mine = await find(stack, kind, number);
  const { app, words, item } = mine;
  const { qbittorrent, jellyfin } = stack;
  // First all the questions. Doesn't qBittorrent answer? Then we stop here, and nothing happened yet.
  const [files, { hasDiary, torrents }, isItsOwn, bins] = await Promise.all([
    filesOf(mine), findTorrents(stack, mine), hasOwnFolder(mine), findBins(stack, app),
  ]);
  const shared = await Promise.all(torrents.map((one) => hasOthers(mine, one)));
  const [going, staying] = [torrents.filter((_, i) => !shared[i]), torrents.filter((_, i) => shared[i])];
  const bytes = sizeOf(kind, item, files.reduce((sum, file) => sum + file.size, 0));

  const key = `${kind} ${number}`;
  unfinished.set(key, bytes);
  await deleteFiles(mine, files, qbittorrent, torrents);
  try {
    await tell(qbittorrent, "start", staying.filter(isRunning)); // the others in there still get shared
    await tell(qbittorrent, "delete", going, { deleteFiles: "true" });
    // The last word means: do you have a list from the internet in there that adds films by itself? Then it can't bring this one back.
    await ask(app, `/api/v3/${words.list}/${item.id}?deleteFiles=${isItsOwn}&${words.exclude}=true`, { method: "DELETE" });
  } catch (problem) {
    throw new Problem(`It's half gone, and I can't finish it now. Wait a minute, and press Delete it again. What went wrong: ${problem.message}`);
  }
  unfinished.delete(key);
  if (kind === "show") for (const { hash } of going) thrownOut.add(hash);
  if (jellyfin) await lookNow(jellyfin).catch(() => {}); // or it stays on your TV for a while. It finds out by itself later
  return { words: `${item.title} is gone${howItWent()}` };

  function howItWent() {
    const size = inBytes(bytes);
    if (staying.length) return " from your library. Its download has more in it than this, so that one stays in qBittorrent. You get the space back when the rest is gone too.";
    if (bins.app) return `. It's in ${app.name}'s recycle bin now, so you get the ${size} back when that's emptied.`;
    if (bins.qbittorrent && going.length) return `. Its download is in your PC's Recycle Bin now, so you get the ${size} back when you empty that.`;
    if (!qbittorrent) return ". I don't know your qBittorrent. Is it still in there? Then delete it there too, or you don't get the space back.";
    if (!hasDiary) return `. ${app.name} doesn't know where it came from. Is it still in qBittorrent? Then delete it there too, or you don't get the space back.`;
    return bytes ? `, and you have ${size} back.` : "."; // nothing of it was here yet
  }
}

// Windows can't delete a file that another program has open. So qBittorrent lets go of it first.
// And nobody looks for it anymore. Or else it could download again, the moment it's gone.
async function deleteFiles(mine, files, qbittorrent, torrents) {
  const { app, words, item } = mine;
  const lookFor = (monitored) => ask(app, `/api/v3/${words.list}/editor`, { method: "PUT", send: { [words.ids]: [item.id], monitored } });
  const running = torrents.filter(isRunning);
  await lookFor(false);
  let left = files;
  try {
    await tell(qbittorrent, "stop", running);
    for (let tries = 1; left.length; tries++) {
      try {
        await ask(app, `/api/v3/${words.files}/bulk`, { method: "DELETE", send: { [words.fileIds]: left.map((file) => file.id) }, seconds: 120 });
        return;
      } catch (problem) {
        // qBittorrent says yes before it has really let go. So give it a few seconds.
        if (problem.what !== "broken" || !running.length || tries === 3) throw problem;
        await wait(1500);
        left = await filesOf(mine);
      }
    }
  } catch (problem) {
    if (problem.what !== "slow") left = await filesOf(mine).catch(() => []);
    // Is all of it still here? Then put everything back the way it was.
    const isWhole = left.length === files.length && problem.what !== "slow";
    if (isWhole) await Promise.allSettled([lookFor(item.monitored), tell(qbittorrent, "start", running)]);
    if (problem.what !== "broken") throw problem;
    const help = "Is somebody watching it, or is it open in another program? Stop it there, and try again.";
    if (isWhole) throw new Problem(`${app.name} can't delete it. ${help}`);
    throw new Problem(`${files.length - left.length} of the ${files.length} files are gone, and ${app.name} can't delete the rest. ${help}`);
  }
}

// Did you throw a show away, and then you want it back? Sonarr can get the same download again. But until it restarts, it thinks
// that one is done already, and never puts it in your library. That's a mistake in Sonarr. So once it's in, we tell it to look.
const thrownOut = new Set();
export async function bringBack({ sonarr, qbittorrent }) {
  if (!thrownOut.size) return;
  for (const { hash, progress, content_path: path } of await ask(qbittorrent, "/api/v2/torrents/info")) {
    if (progress < 1 || !thrownOut.delete(hash)) continue;
    const send = { name: "DownloadedEpisodesScan", path, downloadClientId: hash.toUpperCase(), importMode: "Copy" };
    await ask(sonarr, "/api/v3/command", { method: "POST", send });
  }
}

async function find(stack, kind, number) {
  const words = kinds[kind];
  const app = stack[words?.type];
  if (!app) throw new Problem("I don't know that app yet. Connect it first, under Apps.", 400);
  const all = await ask(app, `/api/v3/${words.list}`);
  const item = all.find((one) => one[words.number] === number);
  if (!item) throw new Problem(`It isn't in ${app.name} anymore. Load this page again.`, 400);
  return { app, words, item };
}

const filesOf = ({ app, words, item }) => ask(app, `/api/v3/${words.files}?${words.id}=${item.id}`);

// Which downloads did this come from? Radarr's diary has their ids, and qBittorrent knows them too, in small letters.
// So we never touch a download that Radarr or Sonarr didn't get for this one.
async function findTorrents({ qbittorrent }, { app, words, item }) {
  const diary = await ask(app, `/api/v3/${words.history}?${words.id}=${item.id}`);
  const ids = new Set(diary.map((line) => line.downloadId?.toLowerCase()).filter(Boolean)); // not every line is about a download
  const all = qbittorrent && ids.size ? await ask(qbittorrent, "/api/v2/torrents/info") : [];
  return { hasDiary: ids.size > 0, torrents: all.filter(({ hash }) => ids.has(hash)) };
}

const isSeeding = ({ state }) => /^(uploading|stalledUP|forcedUP|queuedUP)$/.test(state);
const isRunning = ({ state }) => !/^(stopped|paused)/.test(state);

// Some downloads have three films in them. Is one of the others still on your list? Then it isn't ours to delete.
async function hasOthers({ app, words, item }, { hash }) {
  const { records } = await ask(app, `/api/v3/history?pageSize=1000&downloadId=${hash.toUpperCase()}`);
  return records.some((line) => line[words.id] !== item.id);
}

// Is this folder inside one of your library folders? If it IS the library folder, all of your films would go with it.
async function hasOwnFolder({ app, item }) {
  const roots = await ask(app, "/api/v3/rootfolder");
  const isIn = (inside, outside) => plain(inside).startsWith(plain(outside));
  return roots.some(({ path }) => isIn(item.path, path)) && !roots.some(({ path }) => isIn(path, item.path));
}
const plain = (path) => `${path.replaceAll("\\", "/").replace(/\/+$/, "").toLowerCase()}/`;

// Radarr and Sonarr can have a recycle bin of their own, and qBittorrent can use the one from Windows.
async function findBins({ qbittorrent }, app) {
  const [{ recycleBin }, settings] = await Promise.all([
    ask(app, "/api/v3/config/mediamanagement"),
    qbittorrent && ask(qbittorrent, "/api/v2/app/preferences"),
  ]);
  return { app: Boolean(recycleBin), qbittorrent: settings?.torrent_content_remove_option === "MoveToTrash" };
}

async function tell(qbittorrent, what, torrents, more) {
  if (!torrents.length) return;
  await ask(qbittorrent, `/api/v2/torrents/${what}`, { method: "POST", form: { hashes: torrents.map((one) => one.hash).join("|"), ...more } });
}
