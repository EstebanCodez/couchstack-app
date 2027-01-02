// The copies that the pretend Radarr and Sonarr find, and what happens when you pick one.
import { isShow, minutesAgo } from "./world.js";

const GB = 1024 ** 3;
const copy = (name, quality, resolution, gigabytes, seeders, rejections = [], extra = {}) => ({ name, quality, resolution, gigabytes, seeders, rejections, ...extra });
const kept = "Existing file meets cutoff: WEBDL-1080p";
const german = [{ id: 4, name: "German" }];

const movieCopies = [
  copy("2160p.BluRay.REMUX.HEVC-BIG", "Remux-2160p", 2160, 61, 88, ["Remux-2160p is not wanted in profile", kept]),
  copy("1080p.BluRay.x264-GOOD", "Bluray-1080p", 1080, 8.4, 512, [kept]),
  copy("GERMAN.1080p.BluRay.x264-DE", "Bluray-1080p", 1080, 7.5, 40, ["English is wanted, but found German"], { languages: german }),
  copy("1080p.WEB-DL.H265-SMALL", "WEBDL-1080p", 1080, 2.1, 131, [kept]),
  copy("1080p.WEBRip.x265-DEAD", "WEBRip-1080p", 1080, 1.9, 0, ["Not enough seeders: 0. Minimum seeders: 1"]),
  copy("720p.BluRay.x264-SMALLER", "Bluray-720p", 720, 1.3, 64, ["Bluray-720p is not wanted in profile"]),
  copy("COMPLETE.BLURAY-DISC", "BR-DISK", 1080, 40, 9, ["Raw Bluray release"]),
];
const showCopies = [
  copy("1080p.WEB-DL.H264-GOOD", "WEBDL-1080p", 1080, 7.2, 210),
  copy("720p.WEB-DL.H264-SMALL", "WEBDL-720p", 720, 3, 95, ["WEBDL-720p is not wanted in profile"]),
  copy("E03.1080p.HDTV.x264-ONE", "HDTV-1080p", 1080, 1.1, 12, [], { episode: 3 }),
];

export const episodeId = (show, season, i) => show.id * 10_000 + season * 100 + i;
const allEpisodes = (show) => show.episodes.flatMap((many, s) => (show.seasons.includes(s + 1) && (show.onlySeason ?? s + 1) === s + 1 ? Array.from({ length: many }, (_, i) => episodeId(show, s + 1, i)) : []));

// A second download, next to the first one, or next to the one you have.
const other = (item) => item.other && { ...item, ...item.other };

// Its lines in the queue. A whole season is one download with a line for each episode in it.
export const linesOf = (item, line) => [item, other(item)].filter((one) => one && ["downloading", "moving"].includes(one.stage) && !one.isForgotten).flatMap((one) => {
  const number = item.id * 10 + (one === item ? 0 : 1);
  const about = { id: number, title: one.torrentName ?? one.release ?? `${item.title}.first`, ...line(one) };
  if (one.state) about.trackedDownloadState = one.state;
  if (!isShow(item)) return [{ movieId: item.id, ...about }];
  return (one.picked ?? allEpisodes(item)).map((episode) => ({ seriesId: item.id, episodeId: episode, ...about }));
});

export function copiesOf(world, app) {
  const isMovie = app === "radarr";
  const mine = () => world.list.filter((item) => isShow(item) !== isMovie);
  const byId = (id) => mine().find((item) => item.id === Number(id));

  // The way they write down one copy.
  const describe = (item, season) => (one, i) => {
    const title = `${item.title.replaceAll(" ", ".")}.${isMovie ? item.year : `S0${season}`}${one.episode ? "" : "."}${one.name}`;
    const numbers = one.episode ? [one.episode] : Array.from({ length: item.episodes?.[season - 1] }, (_, n) => n + 1);
    return {
      guid: `https://site.example/${title}?passkey=secret`, indexerId: 1, title, size: one.gigabytes * GB, seeders: one.seeders, protocol: one.protocol ?? "torrent",
      quality: { quality: { name: one.quality, resolution: one.resolution } }, languages: one.languages ?? [{ id: 1, name: "English" }],
      rejections: one.rejections, downloadAllowed: !one.refused, releaseWeight: i,
      ...(isMovie ? { mappedMovieId: item.id } : {
        mappedSeriesId: item.id, seasonNumber: season,
        mappedEpisodeInfo: numbers.map((number) => ({ id: episodeId(item, season, number - 1), seasonNumber: season, episodeNumber: number })),
      }),
    };
  };

  return {
    "GET /api/v3/release": async ({ params }) => {
      world.searched = (world.searched ?? 0) + 1;
      if (world.secondsEach || world.slowSites) await new Promise((done) => setTimeout(done, world.slowSites ?? 2000));
      const episode = Number(params.get("episodeId")); // one episode? Its number says which show and which season
      const item = byId(episode ? Math.floor(episode / 10_000) : params.get(isMovie ? "movieId" : "seriesId"));
      const season = episode ? Math.floor((episode % 10_000) / 100) : Number(params.get("seasonNumber"));
      const all = (world.copies ?? (isMovie ? movieCopies : showCopies)).map(describe(item, season));
      world.found = new Map(all.map((one) => [one.guid, { item, ...one }]));
      return [200, all];
    },
    "POST /api/v3/release": ({ body }) => {
      const found = world.found?.get(body.guid);
      if (!found) return [404, { message: "Couldn't find requested release in cache, try searching again" }];
      if (world.siteGone) return [409, { message: "Getting release from indexer failed" }];
      const { item, title, size, quality, mappedEpisodeInfo } = found;
      item.downloads = (item.downloads ?? 0) + 1;
      item.other = {
        stage: "downloading", percent: 0, release: title, size, lines: quality.quality.resolution, said: undefined, state: undefined, dead: false,
        picked: mappedEpisodeInfo?.map((one) => one.id), downloadId: `PICKED${item.id}N${item.downloads}`, isForgotten: world.hadBefore, // then Sonarr never puts it in its queue
        found: minutesAgo(0),
      };
      return [200, body];
    },
    "DELETE /api/v3/queue/:id": ({ id, params }) => {
      const item = byId(Math.floor(id / 10));
      world.stoppedOne = { id, isGone: params.get("removeFromClient") === "true", isBlocked: params.get("blocklist") === "true", isQuiet: params.get("skipRedownload") === "true" };
      if (params.get("skipRedownload") === "false") (world.again ??= []).push(item.title); // then it looks for another one by itself
      if (id % 10) delete item.other;
      else Object.assign(item, { stage: "looking", percent: 0, said: undefined, rare: true });
      return [200, {}];
    },
    "GET /api/v3/config/downloadclient": () => [200, { autoRedownloadFailed: !world.noRetry }],
    // What's in a download that they didn't want by themselves.
    "GET /api/v3/manualimport": ({ params }) => {
      const item = mine().find((one) => one.other?.downloadId === params.get("downloadId"));
      if (!item) return [200, []];
      const file = { size: item.other.size, path: `C:\\data\\downloads\\${item.other.release}.mkv`, quality: {}, languages: [], rejections: item.other.said ? [{ reason: item.other.said }] : [] };
      const about = isMovie ? { movie: { id: item.id } } : { series: { id: item.id }, episodes: item.other.picked.map((id) => ({ id })) };
      world.scans = (world.scans ?? 0) + 1;
      return [200, [{ ...file, size: 9, path: "C:\\data\\downloads\\Making.Of.mkv", ...about }, { ...file, ...about }]]; // and an extra, that nobody needs
    },
  };
}

// The diary: what they got because you picked it.
export const grabsOf = (item) => (item.other ? (item.other.picked ?? [undefined]).map((episode) => ({
  eventType: "grabbed", sourceTitle: item.other.release, [isShow(item) ? "seriesId" : "movieId"]: item.id, date: item.other.found, downloadId: item.other.downloadId, episodeId: episode, series: { tvdbId: item.number }, data: { releaseSource: item.other.source ?? "InteractiveSearch" },
})) : []);

// It's in. The old one goes, and this one takes its place.
export function swapIn(item) {
  const { release, size, lines, picked } = item.other;
  delete item.other;
  if (picked?.length === 1) return; // one episode. The rest of the season stays what it was
  Object.assign(item, { stage: "here", percent: 100, release, size: isShow(item) ? size / picked.length : size, lines, came: minutesAgo(0) });
}
