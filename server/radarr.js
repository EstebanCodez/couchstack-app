// Films: what we ask Radarr about them, and how.
import { ask, Problem } from "./apps.js";
import { folderName } from "./jellyfin.js";
import { checkRoom } from "./room.js";
import { describe } from "./words.js";

const searchNow = true; // false: put it on the list and do nothing else
const wantedProfile = "HD-1080p";
const plenty = 100 * 1024 ** 3; // 100 GB

export async function findFilms(radarr, words) {
  const films = await ask(radarr, `/api/v3/movie/lookup?term=${encodeURIComponent(words)}`);
  return films.map((film) => ({
    kind: "film",
    number: film.tmdbId,
    title: film.title,
    year: film.year || null, // 0 means Radarr doesn't know
    poster: posterOf(film),
    added: Boolean(film.id), // only films on your list have an id
  }));
}

// For some old films Radarr has no date at all. Then it thinks they aren't out yet, and never looks.
const isUndated = (film) =>
  film.year && film.year < new Date().getFullYear() && !(film.inCinemas || film.digitalRelease || film.physicalRelease);

// How long it plays. Doesn't Radarr know? Then it counts with 110 minutes itself, so we do too.
const minutesOf = (film) => film.runtime || 110;

export async function addFilm(radarr, number) {
  const [[film], folder, profile] = await Promise.all([
    ask(radarr, `/api/v3/movie/lookup?term=tmdb:${number}`),
    pickFolder(radarr),
    pickProfile(radarr),
  ]);
  if (!film) throw new Problem("Radarr doesn't know that film.", 400);

  const send = {
    tmdbId: number,
    qualityProfileId: profile.id,
    rootFolderPath: folder.path,
    minimumAvailability: isUndated(film) ? "announced" : "released",
    monitored: searchNow,
    addOptions: { searchForMovie: searchNow },
  };
  await checkRoom(radarr, send, minutesOf(film));
  await ask(radarr, "/api/v3/movie", { method: "POST", send });
}

// Every film on your list, with a sentence that says how it's doing.
export async function listFilms(radarr, { downloads, paused }) {
  const [films, queue, health, searches, justStarted] = await Promise.all([
    ask(radarr, "/api/v3/movie"),
    ask(radarr, "/api/v3/queue/details"),
    ask(radarr, "/api/v3/health"),
    findSearches(radarr),
    hasJustStarted(radarr),
  ]);
  return films.map((film) => ({
    kind: "film",
    number: film.tmdbId,
    title: film.title,
    year: film.year,
    folder: folderName(film.path),
    poster: posterOf(film),
    asked: latest(film.added, film.lastSearchTime, searches.get(film.id)?.since), // with Add, or with Find and download
    found: queue.find((line) => line.movieId === film.id)?.added, // when it found the copy that's coming in
    came: film.movieFile?.dateAdded, // when it got here. There's no file yet? Then it's empty
    ...describe({
      app: radarr.name,
      here: film.hasFile,
      lines: queue.filter((line) => line.movieId === film.id),
      health,
      wanted: film.monitored && (film.isAvailable || !isUndated(film)),
      out: film.isAvailable,
      searching: searches.get(film.id)?.isBusy,
      justStarted,
      looked: film.lastSearchTime,
      added: film.added,
      downloads,
      paused,
    }),
  }));
}

// Find and download, right now. A film nobody was looking for gets switched on first.
export async function lookForFilm(radarr, number) {
  const [film] = await ask(radarr, `/api/v3/movie?tmdbId=${number}`);
  if (!film) throw new Problem("That film isn't on your list.", 400);
  await checkRoom(radarr, film, minutesOf(film));
  const send = { movieIds: [film.id], monitored: true };
  if (isUndated(film)) send.minimumAvailability = "announced"; // or else it waits forever
  await ask(radarr, "/api/v3/movie/editor", { method: "PUT", send });
  await ask(radarr, "/api/v3/command", { method: "POST", send: { name: "MoviesSearch", movieIds: [film.id] } });
}

// From here on it's things that work the same in Sonarr. So sonarr.js borrows them.
export function posterOf(item) {
  const image = item.images.find((one) => one.coverType === "poster");
  return image?.remoteUrl?.replace("/original/", "/w342/") ?? null; // w342 is small and quick to load
}

// The first folder with plenty of room, or else the one with the most. One in OneDrive only when there's no other.
export async function pickFolder(app) {
  const all = await ask(app, "/api/v3/rootfolder");
  if (!all.length) throw new Problem(`${app.name} doesn't know where to put this. In ${app.name}, open Settings > Media Management, click Add Root Folder, and pick a folder. Then try again.`, 400);
  const open = all.filter((folder) => folder.accessible !== false);
  if (!open.length) throw new Problem(`${app.name} can't open ${all[0].path}. Is it on a drive that you plug in? Plug it in, and try again. Did you move that folder, or give it another name? Then put it back.`, 400);
  const safe = open.filter((folder) => !/[\\/]OneDrive/i.test(folder.path));
  const good = safe.length ? safe : open;
  return good.find((folder) => folder.freeSpace > plenty) ?? good.sort((a, b) => b.freeSpace - a.freeSpace)[0];
}

export async function pickProfile(app) {
  const profiles = await ask(app, "/api/v3/qualityprofile");
  return profiles.find((one) => one.name === wantedProfile) ?? profiles.find((one) => one.name.includes("1080")) ?? profiles[0];
}

// These apps write a time with the year first. So in alphabetical order, the last one is the latest.
export const latest = (...times) => times.filter(Boolean).sort().at(-1);

// What it's looking for, and what it was looking for a few minutes ago. For each film or show: since when, and is it still busy?
// A search can take two minutes. Only when it's done does Radarr write down that it looked.
export async function findSearches(app) {
  const jobs = await ask(app, "/api/v3/command");
  const searches = new Map();
  for (const { name, status, queued, body } of jobs) {
    if (!name.endsWith("Search")) continue; // it has other jobs too
    const isBusy = status === "queued" || status === "started";
    for (const id of body.movieIds ?? [body.seriesId]) {
      const other = searches.get(id); // season 2 a minute after season 1? Then one show has two searches
      searches.set(id, { isBusy: isBusy || other?.isBusy, since: latest(queued, other?.since) });
    }
  }
  return searches;
}

// It starts with an empty queue. Only after half a minute or more does it ask qBittorrent what was coming in.
export async function hasJustStarted(app) {
  const { startTime } = await ask(app, "/api/v3/system/status");
  return Date.now() - new Date(startTime) < 90_000;
}
