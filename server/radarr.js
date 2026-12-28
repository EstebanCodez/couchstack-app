// Movies: what we ask Radarr about them, and how.
import { ask, Problem } from "./apps.js";
import { folderName } from "./jellyfin.js";
import { checkRoom } from "./room.js";
import { describe } from "./words.js";

const searchNow = true; // false: put it on the list and do nothing else
const wantedProfile = "HD-1080p";
const plenty = 100 * 1024 ** 3; // 100 GB

export async function findMovies(radarr, words) {
  const movies = await ask(radarr, `/api/v3/movie/lookup?term=${encodeURIComponent(words)}`);
  return movies.map((movie) => ({
    kind: "movie",
    number: movie.tmdbId,
    title: movie.title,
    year: movie.year || null, // 0 means Radarr doesn't know
    poster: posterOf(movie),
    added: Boolean(movie.id), // only movies on your list have an id
  }));
}

// For some old movies Radarr has no date at all. Then it thinks they aren't out yet, and never looks.
const isUndated = (movie) =>
  movie.year && movie.year < new Date().getFullYear() && !(movie.inCinemas || movie.digitalRelease || movie.physicalRelease);

// How long it plays. Doesn't Radarr know? Then it counts with 110 minutes itself, so we do too.
const minutesOf = (movie) => movie.runtime || 110;

export async function addMovie(radarr, number) {
  const [[movie], folder, profile] = await Promise.all([
    ask(radarr, `/api/v3/movie/lookup?term=tmdb:${number}`),
    pickFolder(radarr),
    pickProfile(radarr),
  ]);
  if (!movie) throw new Problem("Radarr doesn't know that movie.", 400);

  const send = {
    tmdbId: number,
    qualityProfileId: profile.id,
    rootFolderPath: folder.path,
    minimumAvailability: isUndated(movie) ? "announced" : "released",
    monitored: searchNow,
    addOptions: { searchForMovie: searchNow },
  };
  await checkRoom(radarr, send, minutesOf(movie));
  await ask(radarr, "/api/v3/movie", { method: "POST", send });
}

// Every movie on your list, with a sentence that says how it's doing.
export async function listMovies(radarr, { downloads, paused }) {
  const [movies, queue, health, searches, justStarted] = await Promise.all([
    ask(radarr, "/api/v3/movie"),
    ask(radarr, "/api/v3/queue/details"),
    ask(radarr, "/api/v3/health"),
    findSearches(radarr),
    hasJustStarted(radarr),
  ]);
  return movies.map((movie) => ({
    kind: "movie",
    number: movie.tmdbId,
    title: movie.title,
    year: movie.year,
    folder: folderName(movie.path),
    poster: posterOf(movie),
    asked: latest(movie.added, movie.lastSearchTime, searches.get(movie.id)?.since), // with Add, or with Find and download
    found: queue.find((line) => line.movieId === movie.id)?.added, // when it found the copy that's coming in
    came: movie.movieFile?.dateAdded, // when it got here. There's no file yet? Then it's empty
    ...describe({
      app: radarr.name,
      here: movie.hasFile,
      lines: queue.filter((line) => line.movieId === movie.id),
      health,
      wanted: movie.monitored && (movie.isAvailable || !isUndated(movie)),
      out: movie.isAvailable,
      searching: searches.get(movie.id)?.isBusy,
      justStarted,
      looked: movie.lastSearchTime,
      added: movie.added,
      downloads,
      paused,
    }),
  }));
}

// Find and download, right now. A movie nobody was looking for gets switched on first.
export async function lookForMovie(radarr, number) {
  const [movie] = await ask(radarr, `/api/v3/movie?tmdbId=${number}`);
  if (!movie) throw new Problem("That movie isn't on your list.", 400);
  await checkRoom(radarr, movie, minutesOf(movie));
  const send = { movieIds: [movie.id], monitored: true };
  if (isUndated(movie)) send.minimumAvailability = "announced"; // or else it waits forever
  await ask(radarr, "/api/v3/movie/editor", { method: "PUT", send });
  await ask(radarr, "/api/v3/command", { method: "POST", send: { name: "MoviesSearch", movieIds: [movie.id] } });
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

// What it's looking for, and what it was looking for a few minutes ago. For each movie or show: since when, and is it still busy?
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
