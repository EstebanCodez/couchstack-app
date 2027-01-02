// Your library: what you have, how big it is, and how to get rid of it again.
import { setTimeout as wait } from "node:timers/promises";
import { ask, Problem } from "./apps.js";
import { clearFolder } from "./emptyfolder.js";
import { findPages, folderName, lookNow } from "./jellyfin.js";
import { posterOf } from "./radarr.js";
import { inBytes } from "./words.js";

// Radarr and Sonarr do the same work, with other words for it.
const kinds = {
  movie: { type: "radarr", list: "movie", exclude: "addImportExclusion", number: "tmdbId", history: "history/movie", files: "moviefile", id: "movieId", ids: "movieIds", fileIds: "movieFileIds" },
  show: { type: "sonarr", list: "series", exclude: "addImportListExclusion", number: "tvdbId", history: "history/series", files: "episodefile", id: "seriesId", ids: "seriesIds", fileIds: "episodeFileIds" },
};

// What we started to throw away, and couldn't finish: "movie 653" gives you how big it was. Its files are gone already, but it still
// takes room in qBittorrent. So it stays on the page until you've pressed Remove again.
const unfinished = new Map();
export const isHalfGone = () => unfinished.size > 0;
// To delete something, qBittorrent has to stop first. Does that go wrong halfway? Then the next try still knows which ones were going.
const stopped = new Set();
// Did you ask for it again in the meantime? Then somebody looks for it, and it starts from nothing.
const sizeOf = (kind, item, bytes) => bytes || (!item.monitored && unfinished.get(`${kind} ${item[kinds[kind].number]}`)) || 0;

// Everything that's on your drive. Something you asked for that isn't here yet stays on the Search page.
export async function readLibrary(stack, host) {
  const { radarr, sonarr, jellyfin } = stack;
  const [movies, shows, pages] = await Promise.allSettled([
    radarr ? ask(radarr, "/api/v3/movie") : [],
    sonarr ? ask(sonarr, "/api/v3/series") : [],
    jellyfin ? findPages(jellyfin, host) : null,
  ]);
  const items = [
    ...(movies.value ?? []).map((movie) => describe("movie", movie, movie.movieFile)),
    ...(shows.value ?? []).map((show) => describe("show", show, show.statistics)),
  ].filter((item) => item.bytes > 0);
  if (pages.value) {
    for (const item of items) item.link = pages.value.get(`${item.kind} ${item.number}`) ?? pages.value.get(`${item.kind} ${item.folder}`) ?? null;
  }
  const without = { movies: "Can't load your movies", shows: "Can't load your shows", pages: "Can't check Jellyfin" };
  const notes = Object.entries({ movies, shows, pages })
    .filter(([, answer]) => answer.reason)
    .map(([what, answer]) => ({ title: without[what], words: answer.reason.message }));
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

// You clicked one. How good is the picture?
export async function lookInside(stack, kind, number) {
  const mine = await find(stack, kind, number);
  const files = await filesOf(mine);
  const sharpness = files.map((file) => file.quality?.quality?.resolution).filter(Boolean);
  const quality = [...new Set(sharpness)].sort((a, b) => b - a).map((lines) => (lines >= 2160 ? "4K" : `${lines}p`));
  return { quality: new Intl.ListFormat("en").format(quality) };
}

// Throws it away: the files, the download in qBittorrent, and its place on the list. All three, or else it downloads again,
// or you don't get the space back.
export async function remove(stack, kind, number) {
  const mine = await find(stack, kind, number);
  const { app, words, item } = mine;
  const { qbittorrent, jellyfin } = stack;
  // First all the questions. Doesn't qBittorrent answer? Then we stop here, and nothing happened yet.
  const [files, { ids, torrents }, isItsOwn, bins] = await Promise.all([
    filesOf(mine), findTorrents(stack, mine), hasOwnFolder(mine), findBins(stack, app),
  ]);
  const shared = await Promise.all(torrents.map((one) => hasOthers(mine, one)));
  const [going, staying] = [torrents.filter((_, i) => !shared[i]), torrents.filter((_, i) => shared[i])];
  const bytes = sizeOf(kind, item, files.reduce((sum, file) => sum + file.size, 0));

  const key = `${kind} ${number}`;
  const wasHalfGone = unfinished.has(key);
  unfinished.set(key, bytes);
  await deleteFiles(mine, files, qbittorrent, torrents).catch((problem) => {
    if (problem.isWhole && !wasHalfGone) unfinished.delete(key); // nothing happened, so there's nothing to finish
    throw problem;
  });
  try {
    await tell(qbittorrent, "start", staying.filter(wasRunning)); // the others in there still get shared
    await tell(qbittorrent, "delete", going, { deleteFiles: "true" });
    for (const { hash } of torrents) stopped.delete(hash);
    if (kind === "show") for (const id of ids) if (!staying.some((one) => one.hash === id)) thrownOut.set(id, number);
    // The last word means: do you have a list from the internet in there that adds movies by itself? Then it can't bring this one back.
    await ask(app, `/api/v3/${words.list}/${item.id}?deleteFiles=${isItsOwn}&${words.exclude}=true`, { method: "DELETE" });
  } catch (problem) {
    throw new Problem(`Only part of it was deleted. Wait a minute, then click Delete again. ${problem.message}`);
  }
  unfinished.delete(key);
  if (isItsOwn) clearFolder(app, item.path).catch(() => {}); // nobody has to wait for that
  // It asks qBittorrent only once a minute. Until then it thinks that the download is still there, and you can't add this one again.
  await ask(app, "/api/v3/command", { method: "POST", send: { name: "RefreshMonitoredDownloads" } }).catch(() => {});
  if (jellyfin) await lookNow(jellyfin).catch(() => {}); // or it stays on your TV for a while. It finds out by itself later
  return { words: `${item.title} was deleted${howItWent()}` };

  function howItWent() {
    const size = inBytes(bytes);
    if (staying.length) return " from your library. Its download contains more than this, so it stays in qBittorrent. You get the space back when the rest is deleted too.";
    if (bins.app) return `. It's in ${app.name}'s recycle bin now, so you get the ${size} back when that's emptied.`;
    if (bins.qbittorrent && going.length) return `. Its download is in your PC's Recycle Bin now, so you get the ${size} back when you empty that.`;
    if (!qbittorrent) return ". qBittorrent isn't connected. If the download is still in qBittorrent, delete it there too, or you won't get the space back.";
    if (!ids.size) return `. ${app.name} doesn't know which download it came from. If it's still in qBittorrent, delete it there too, or you won't get the space back.`;
    return bytes ? `. That freed up ${size}.` : "."; // nothing of it was here yet
  }
}

// Windows can't delete a file that another program has open. So qBittorrent lets go of it first.
// And nobody looks for it anymore. Or else it could download again, the moment it's gone.
async function deleteFiles(mine, files, qbittorrent, torrents) {
  const { app, words, item } = mine;
  const lookFor = (monitored) => ask(app, `/api/v3/${words.list}/editor`, { method: "PUT", send: { [words.ids]: [item.id], monitored } });
  const running = torrents.filter(wasRunning);
  await lookFor(false).catch((problem) => {
    throw Object.assign(problem, { isWhole: problem.what !== "slow" }); // it said no, so nothing happened yet
  });
  let left = files;
  try {
    for (const { hash } of running) stopped.add(hash);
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
    if (isWhole) {
      const [, going] = await Promise.allSettled([lookFor(item.monitored), tell(qbittorrent, "start", running)]);
      if (!going.reason) for (const { hash } of running) stopped.delete(hash);
    }
    if (problem.what !== "broken") throw Object.assign(problem, { isWhole });
    const help = "If somebody is watching it, or it's open in another program, close it there and try again.";
    if (isWhole) throw Object.assign(new Problem(`${app.name} can't delete it. ${help}`), { isWhole });
    throw new Problem(`${files.length - left.length} of the ${files.length} files are gone, and ${app.name} can't delete the rest. ${help}`);
  }
}

// Did you throw a show away, and then you want it back? Sonarr can get the same download again. But until it restarts, it thinks
// that one is done already, and never puts it in your library. That's a mistake in Sonarr. So once it's in, we tell it to look.
const thrownOut = new Map(); // which show it was
// And until then Sonarr doesn't say that it's coming in either. Is one of them busy in qBittorrent? Then that's it.
export const comesBack = (number, downloads) => [...thrownOut].filter(([, show]) => show === number).map(([id]) => id.toUpperCase()).find((id) => downloads.has(id) && downloads.get(id).state !== "gone");

export async function bringBack({ sonarr, qbittorrent }) {
  if (!thrownOut.size) return;
  for (const { hash, progress, state, content_path: path } of await ask(qbittorrent, "/api/v2/torrents/info")) {
    const show = thrownOut.get(hash);
    if (progress < 1 || state === "moving" || !show) continue;
    thrownOut.delete(hash); // two looks at the same time? Then only one of them tells Sonarr
    const send = { name: "DownloadedEpisodesScan", path, downloadClientId: hash.toUpperCase(), importMode: "Copy" };
    await ask(sonarr, "/api/v3/command", { method: "POST", send }).catch((problem) => {
      thrownOut.set(hash, show); // it didn't hear that, so the next look tells it again
      throw problem;
    });
  }
}

async function find(stack, kind, number) {
  const words = kinds[kind];
  const app = stack[words?.type];
  if (!app) throw new Problem("That app isn't connected yet. Connect it under Apps first.", 400);
  const all = await ask(app, `/api/v3/${words.list}`);
  const item = all.find((one) => one[words.number] === number);
  if (!item) {
    unfinished.delete(`${kind} ${number}`); // so there's nothing left to finish
    throw new Problem(`It isn't in ${app.name} anymore. Close this and open Library again.`, 400);
  }
  return { app, words, item };
}

const filesOf = ({ app, words, item }) => ask(app, `/api/v3/${words.files}?${words.id}=${item.id}`);

// Which downloads did this come from? Radarr's diary has their ids, and qBittorrent knows them too, in small letters.
// So we never touch a download that Radarr or Sonarr didn't get for this one.
async function findTorrents({ qbittorrent }, { app, words, item }) {
  const diary = await ask(app, `/api/v3/${words.history}?${words.id}=${item.id}`);
  const ids = new Set(diary.map((line) => line.downloadId?.toLowerCase()).filter(Boolean)); // not every line is about a download
  const all = qbittorrent && ids.size ? await ask(qbittorrent, "/api/v2/torrents/info") : [];
  return { ids, torrents: all.filter(({ hash }) => ids.has(hash)) };
}

const isRunning = ({ state }) => !/^(stopped|paused)/.test(state);
const wasRunning = (one) => isRunning(one) || stopped.has(one.hash);

// Some downloads have three movies in them. Is one of the others still on your list? Then it isn't ours to delete.
export async function hasOthers({ app, words, item }, { hash }) {
  const { records } = await ask(app, `/api/v3/history?pageSize=1000&downloadId=${hash.toUpperCase()}`);
  return records.some((line) => line[words.id] !== item.id);
}

// Is this folder inside one of your library folders? If it IS the library folder, all of your movies would go with it.
async function hasOwnFolder({ app, item }) {
  const roots = await ask(app, "/api/v3/rootfolder");
  const isIn = (inside, outside) => plain(inside).startsWith(plain(outside));
  return roots.some(({ path }) => isIn(item.path, path)) && !roots.some(({ path }) => isIn(path, item.path));
}
export const plain = (path) => `${path.replaceAll("\\", "/").replace(/\/+$/, "").toLowerCase()}/`;

// Radarr and Sonarr can have a recycle bin of their own, and qBittorrent can use the one from Windows.
async function findBins({ qbittorrent }, app) {
  const [{ recycleBin }, settings] = await Promise.all([
    ask(app, "/api/v3/config/mediamanagement"),
    qbittorrent && ask(qbittorrent, "/api/v2/app/preferences"),
  ]);
  return { app: Boolean(recycleBin), qbittorrent: settings?.torrent_content_remove_option === "MoveToTrash" };
}

export async function tell(qbittorrent, what, torrents, more) {
  if (!torrents.length) return;
  await ask(qbittorrent, `/api/v2/torrents/${what}`, { method: "POST", form: { hashes: torrents.map((one) => one.hash).join("|"), ...more } });
}
