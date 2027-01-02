// Pick another copy: every copy that Radarr or Sonarr can find of one movie or season, and getting the one you want.
import { ask, Problem } from "./apps.js";
import { comesBack, hasOthers, tell } from "./library.js";
import { latest } from "./radarr.js";
import { checkSize } from "./room.js";
import { describeDownload, inBytes, secondWords, troubles } from "./words.js";

// Radarr and Sonarr do the same work, with other words for it.
export const kinds = {
  movie: { type: "radarr", list: "movie", number: "tmdbId", id: "movieId", mapped: "mappedMovieId", history: "history/movie", files: "moviefile" },
  show: { type: "sonarr", list: "series", number: "tvdbId", id: "seriesId", mapped: "mappedSeriesId", history: "history/series", files: "episodefile" },
};

const minute = 60_000;

// The seasons you can pick from: the ones that you asked for, or that you have. The first one that isn't complete is the one you came for, most likely.
function seasonsOf(item) {
  return item.seasons
    .filter(({ seasonNumber, monitored, statistics: all }) => seasonNumber > 0 && all?.totalEpisodeCount > 0 && (monitored || all.episodeFileCount > 0))
    .map(({ seasonNumber, monitored, statistics: all }) => ({ number: seasonNumber, missing: monitored && all.episodeFileCount < all.episodeCount }));
}

// A copy of something else, a whole disc that no app can read, or one that isn't a torrent: you can't use those, so you don't see them.
const useless = /^(Wrong|Unknown (Movie|Series)|Unable to (parse|identify)|Raw |Split episode|Sample)/;
const isUsable = (release, { words, item }) =>
  release.downloadAllowed && release.protocol === "torrent" &&
  (release[words.mapped] ?? item.id) === item.id &&
  (words.type === "radarr" || release.mappedEpisodeInfo?.length > 0) &&
  !(release.rejections ?? []).some((reason) => useless.test(reason));

// What's in a copy. The apps only know its name, so the kind of video has to come from there.
function describe({ title, size, seeders, quality, languages = [], rejections = [], mappedEpisodeInfo: episodes }, season) {
  const spoken = languages.map((one) => one.name).filter((name) => !["Unknown", "Original"].includes(name));
  return {
    name: title,
    quality: qualityOf(quality?.quality ?? {}),
    video: videos.find(([pattern]) => pattern.test(title))?.[1] ?? null,
    language: spoken.some((name) => name !== "English") ? new Intl.ListFormat("en").format(spoken) : null, // only English? No need to say so
    episodes: episodes ? episodeWords(episodes, season) : null,
    bytes: size, // for the order
    size: inBytes(size),
    seeders: seeders ?? null,
    warning: seeders === 0 ? "Nobody is sharing it right now, so it won't download." : warningFor(rejections),
  };
}

const videos = [[/\b(x|h[. ]?)265\b|\bhevc\b/i, "H.265"], [/\b(x|h[. ]?)264\b|\bavc\b/i, "H.264"], [/\bav1\b/i, "AV1"], [/\b(xvid|divx)\b/i, "XviD"]];
const sources = [[/scr/i, "leaked early"], [/remux/i, "Remux"], [/bluray|bdrip/i, "Blu-ray"], [/web/i, "web"], [/tv/i, "TV"], [/dvd/i, "DVD"], [/cam|telesync|telecine|workprint|regional/i, "filmed in a theater"]];

// "Bluray-1080p" is what they call it. "1080p Blu-ray" is what a box in a store says.
function qualityOf({ name = "Unknown", resolution }) {
  const lines = resolution >= 2160 ? "4K" : resolution ? `${resolution}p` : "";
  const source = sources.find(([pattern]) => pattern.test(name))?.[1];
  return [lines, source].filter(Boolean).join(" ") || "Quality unknown";
}

function episodeWords(episodes, season) {
  const seasons = [...new Set(episodes.map((one) => one.seasonNumber))].sort((a, b) => a - b);
  if (seasons.length > 1) return `Seasons ${seasons[0]} to ${seasons.at(-1)}`;
  const numbers = episodes.map((one) => one.episodeNumber).sort((a, b) => a - b);
  const which = seasons[0] === season ? "" : `Season ${seasons[0]}, `;
  if (numbers.length === 1) return `${which}Episode ${numbers[0]}`;
  return `${which}Episodes ${numbers[0]} to ${numbers.at(-1)}`;
}

// Why Radarr or Sonarr wouldn't take it by itself. Reasons about the copy you have don't count, because you want another one.
const known = [
  [/larger than maximum/, "Bigger than your size limit."],
  [/smaller than minimum/, "Smaller than your minimum size."],
  [/not wanted in profile/, "Not a quality that you asked for."],
  [/^Full season release rejected/, "Not every episode is out yet, so this is probably a fake."],
  [/blocklisted/, "It went wrong before, or you swapped it for another one."],
  [/Not enough seeders/, "Hardly anybody shares it."],
  [/is wanted, but found/, "Not in the language that you asked for."],
  [/Hardcode subs/i, "It has subtitles that you can't turn off."],
  [/ignored terms|required terms|Custom Formats .* below/, "Your settings don't allow it."],
];
const noise = /^(Existing|Release in queue|Quality for release in queue|Has same|Recent grab|CDH|Proper|Repack|Season pack does not|Full season pack|Multi-season|Last episode|Only \d|Release group|Unable to determine)|grab event in history|not monitored|existing release group|contains more episodes|unable to validate size|considered available|matches an alias/;

function warningFor(rejections) {
  const reasons = rejections.filter((reason) => !noise.test(reason));
  const words = reasons.map((reason) => known.find(([pattern]) => pattern.test(reason))?.[1] ?? `${reason.replace(/\.$/, "")}.`);
  return [...new Set(words)].join(" ") || null;
}

// Would Radarr or Sonarr take this one by themselves? And does somebody share it?
export const isGood = (release, mine) => isUsable(release, mine) && release.seeders > 0 && !warningFor(release.rejections ?? []);

// What's going on with it now: what Radarr or Sonarr has in its queue, its diary, and what qBittorrent has that isn't in that queue.
// It needs a while before a new one is in there, and one that Sonarr had before never is.
async function lookNow(stack, { app, words, item }) {
  const [queue, diary, torrents] = await Promise.all([
    ask(app, "/api/v3/queue/details"),
    ask(app, `/api/v3/${words.history}?${words.id}=${item.id}`),
    stack.qbittorrent ? ask(stack.qbittorrent, "/api/v2/torrents/info").catch(() => []) : [],
  ]);
  const lines = queue.filter((line) => line[words.id] === item.id);
  const downloads = new Map(); // by id: how to stop it, which episodes it's about, and what it's called
  for (const [id, group] of Map.groupBy(lines, (line) => line.downloadId ?? `line ${line.id}`)) {
    downloads.set(id, { lines: group, episodes: group.map((line) => line.episodeId), isComing: group.some((line) => line.trackedDownloadState === "downloading") });
  }
  for (const torrent of torrents) {
    const id = torrent.hash.toUpperCase();
    const isComing = torrent.progress < 1 && !/^checking|UP$/.test(torrent.state); // UP is what it says once it had all of it
    const grabs = diary.filter((line) => line.eventType === "grabbed" && line.downloadId === id);
    if (isComing && grabs.length && !downloads.has(id)) downloads.set(id, { torrent, isComing, episodes: grabs.map((line) => line.episodeId) });
  }
  for (const [id, one] of downloads) {
    const grabs = diary.filter((line) => line.eventType === "grabbed" && line.downloadId === id);
    const since = new Date(latest(...grabs.map((line) => line.date)) ?? 0);
    // Which of its episodes are in already? Is it stuck, with only a part of them in? Then the rest can come from another copy.
    const isStuck = one.lines?.some((line) => line.trackedDownloadState === "importBlocked");
    const isIn = new Set(diary.filter((line) => /Imported$/.test(line.eventType) && ((isStuck && grabs.length) || line.downloadId === id) && new Date(line.date) >= since).map((line) => line.episodeId));
    one.left = one.episodes.filter((episode) => episode === undefined || !isIn.has(episode)); // what it still has to bring
    // What it's called on the site is in the diary. In the queue it has the name from qBittorrent, and that can be another one.
    one.names = [...(one.lines ?? []).map((line) => line.title), ...grabs.map((line) => line.sourceTitle)];
  }
  return downloads;
}
const namesOf = (downloads) => [...downloads.values()].flatMap((one) => one.names);

// Two copies of the same thing? The one that's in last would win. So the old one goes, and it can't come back by itself.
// Not when it's shared with another movie, when it still brings episodes that the new one doesn't have, or when nobody shares the new one.
// Then you'd have nothing. Gives back if one like that goes on.
async function stopOld(stack, mine, downloads, release) {
  const isNew = new Set(release.mappedEpisodeInfo?.map((one) => one.id) ?? [undefined]); // a movie has no episodes
  let goesOn = false;
  for (const [id, { lines, torrent, episodes, left, isComing }] of downloads) {
    if (!episodes.some((one) => isNew.has(one))) continue; // it's about other episodes, so leave it
    const isGoingIn = lines?.some((line) => /^import(ing|ed)$/.test(line.trackedDownloadState));
    try {
      if (release.seeders === 0 || isGoingIn || !left.every((one) => isNew.has(one)) || (!id.startsWith("line ") && (await hasOthers(mine, { hash: id })))) {
        goesOn ||= isComing;
        continue;
      }
      if (torrent) await tell(stack.qbittorrent, "delete", [torrent], { deleteFiles: true });
      else await ask(mine.app, `/api/v3/queue/${lines[0].id}?removeFromClient=true&blocklist=true&skipRedownload=true`, { method: "DELETE" });
      downloads.delete(id);
    } catch (problem) {
      if (problem.what === "no") downloads.delete(id); // it's gone already
      else goesOn ||= isComing;
    }
  }
  return goesOn;
}

// The last copy that you picked by hand. What they found by themselves doesn't count.
export function newestPick(diary) {
  const picks = diary.filter((line) => line.eventType === "grabbed" && line.downloadId && line.data?.releaseSource === "InteractiveSearch");
  const date = latest(...picks.map((line) => line.date));
  return picks.find((line) => line.date === date);
}

// Nothing found, because it can't look anywhere? Then say that, and don't remember this answer.
async function blameSites(app, forget) {
  const health = await ask(app, "/api/v3/health").catch(() => []);
  if (!health.some((one) => one.source === "IndexerSearchCheck")) return;
  forget();
  throw new Problem(troubles.IndexerSearchCheck.replace("APP", app.name), 400);
}

async function find(stack, kind, number) {
  const words = kinds[kind];
  const app = stack[words?.type];
  if (!app) throw new Problem("That app isn't connected yet. Connect it under Apps first.", 400);
  const [item] = await ask(app, `/api/v3/${words.list}?${words.number}=${number}`);
  if (!item) throw new Problem(`It isn't in ${app.name} anymore.`, 400);
  return { app, words, item };
}

export function makeCopies(stack) {
  const lists = new Map(); // what they found, so going back to the page doesn't ask every site again. "movie 653 0" gives you the list
  const picks = new Map(); // what you picked a moment ago
  let recalled;

  // The page. It can take a minute or two, because every site gets asked. again is for the button that says so.
  async function list({ kind, number, season, again }) {
    const wanted = await find(stack, kind, number);
    const { app, words, item } = wanted;
    const seasons = kind === "show" ? seasonsOf(item) : [];
    if (kind === "show" && !seasons.length) throw new Problem("You haven't added a season of this show yet. Find it under Search and click Pick seasons.", 400);
    if (kind === "show" && !seasons.some((one) => one.number === season)) season = (seasons.find((one) => one.missing) ?? seasons[0]).number;

    const key = `${kind} ${number} ${season || 0}`;
    let answer = lists.get(key);
    const isOther = answer?.item !== item.id; // did you delete it, and add it again? Then it has a new number, and that list is for the old one
    if (isOther || again || Date.now() - answer.at > 10 * minute) {
      const path = `/api/v3/release?${words.id}=${item.id}${kind === "show" ? `&seasonNumber=${season}` : ""}`;
      answer = { at: Date.now(), item: item.id, found: ask(app, path, { seconds: 240 }) };
      for (const [name, one] of lists) if (Date.now() - one.at > 28 * minute) lists.delete(name); // nobody can use those anymore
      lists.set(key, answer); // did you load the page again while it's busy? Then you wait for the same answer
      const mine = answer;
      mine.found.then(() => (mine.at = Date.now()), () => lists.get(key) === mine && lists.delete(key));
    }
    const releases = await answer.found;
    if (!releases.length) await blameSites(app, () => lists.delete(key));
    const [downloads, files] = await Promise.all([lookNow(stack, wanted), ask(app, `/api/v3/${words.files}?${words.id}=${item.id}`)]);
    const coming = new Set(namesOf(downloads));
    const here = new Set(files.map((file) => file.sceneName).filter(Boolean)); // what the copy you have was called
    const copies = releases
      .map((release, id) => ({ release, id }))
      .filter(({ release }) => isUsable(release, wanted))
      .map(({ release, id }) => ({
        id,
        ...describe(release, season),
        ...(coming.has(release.title) ? { now: "coming" } : here.has(release.title) && { now: "here", warning: null }),
      }));
    copies.sort((a, b) => Boolean(a.warning) - Boolean(b.warning)); // Radarr's own order, but first the ones it has nothing against
    return { title: item.title, year: item.year || null, season: season || null, seasons, copies, list: answer.at };
  }

  // You picked one. Get it, and stop the download that it replaces. What you have on your drive stays until the new one is in.
  async function pick({ kind, number, season, list: at, id }) {
    const mine = await find(stack, kind, number);
    const { app, words, item } = mine;
    const list = lists.get(`${kind} ${number} ${season || 0}`);
    const tooOld = new Problem("This list is out of date. Click Search again, and pick one from the new list.", 400);
    if (list?.at !== at || Date.now() - at > 28 * minute) throw tooOld; // Radarr throws its own list away after half an hour
    const release = (await list.found)[id];
    if (!release || !isUsable(release, mine)) throw tooOld;

    const downloads = await lookNow(stack, mine); // before we ask for the new one, or that one is in here too
    if (namesOf(downloads).includes(release.title)) throw new Problem("That copy is already downloading.", 400);
    await checkSize(app, item, release.size);
    try {
      await ask(app, "/api/v3/release", { method: "POST", send: { guid: release.guid, indexerId: release.indexerId }, seconds: 90 });
    } catch (problem) {
      if (/in cache/.test(problem.message)) throw tooOld;
      if (/from indexer failed/.test(problem.message)) throw new Problem("Can't download that copy. The site doesn't have it anymore, or it's already in qBittorrent. Pick another one.", 400);
      throw problem;
    }
    const mineNow = await ask(app, `/api/v3/${words.history}?${words.id}=${item.id}`).then(newestPick, () => null);
    picks.set(`${kind} ${number}`, { at: Date.now(), id: mineNow?.downloadId });
    downloads.delete(mineNow?.downloadId); // whatever happens, never stop the one that you picked
    const goesOn = await stopOld(stack, mine, downloads, release);
    return { coming: namesOf(downloads), words: goesOn ? "Download started. The other copy keeps downloading too, and may replace this one when it's done." : "Download started." };
  }

  // Radarr needs a few seconds before a new download is on its list, and Sonarr never puts one on it that it had before.
  // Until it does, the row on the Search page says this. And when it's done, it still has to get into your library.
  function lookAt(row, { downloads, paused }) {
    const name = `${row.kind} ${row.number}`;
    const back = row.kind === "show" && row.percent === undefined && !row.second && downloads instanceof Map && !picks.has(name) && comesBack(row.number, downloads);
    if (back) picks.set(name, { at: Date.now(), id: back, isBack: true }); // you threw it away, and added it again
    const mine = picks.get(name);
    if (!mine) return row;
    const own = downloads instanceof Map ? downloads.get(mine.id) : undefined; // how it's doing in qBittorrent, until it's done there
    // Somebody deleted it there. Or you have it already, and cleaned up your downloads.
    if (own) mine.isGone = own.state === "gone" || (own.state === "missingFiles" && row.state === "ready");
    const isComing = own && !mine.isGone;
    if (isComing && row.kind === "show" && row.percent !== undefined && !row.second) return row; // that can be another episode, so don't forget this one
    if (isComing && row.percent === undefined) Object.assign(mine, { at: Date.now(), old: row.came }); // old: the file you have now
    else if (row.second && row.percent !== undefined) Object.assign(mine, { at: Date.now(), old: mine.old ?? row.came });
    if (row.second) return row; // it's on their list
    if (!(downloads instanceof Map) && Date.now() - mine.at > 2 * minute) return row; // qBittorrent is closed, so we can't tell
    if (row.percent !== undefined || new Date(row.came ?? 0) > mine.at || (mine.old && mine.old !== row.came) || (mine.isGone && !own) || Date.now() - mine.at > 2 * minute) {
      picks.delete(name);
      return row;
    }
    const app = row.kind === "movie" ? "Radarr" : "Sonarr";
    const isHere = row.state === "ready";
    if (isHere && !own && mine.old) return { ...row, ...secondWords({ words: "Moving to your library.", state: "waiting", percent: 100 }) };
    if (!own && mine.isBack && !isHere) return { ...row, looked: undefined, ...describeDownload({ app, lines: [{ downloadId: mine.id }], downloads, paused }) };
    if (!own) return { ...row, looked: undefined, words: isHere ? "Ready. The copy you picked is downloading." : "Downloading the copy you picked.", state: isHere ? "ready" : "waiting", second: "waiting" };
    const now = describeDownload({ app, lines: [{ downloadId: mine.id }], downloads, paused });
    return { ...row, looked: undefined, ...(isHere ? secondWords(now) : now), second: now.state };
  }

  // Did Couchstack start again while one like that comes in? Sonarr's diary still knows what you picked. Asked once.
  async function recall() {
    const { sonarr } = stack;
    if (!sonarr || recalled === sonarr.address) return;
    const { records } = await ask(sonarr, "/api/v3/history?pageSize=200&eventType=1&includeSeries=true&sortKey=date&sortDirection=descending");
    recalled = sonarr.address;
    for (const line of records) {
      const name = `show ${line.series?.tvdbId}`;
      if (line.data?.releaseSource === "InteractiveSearch" && !picks.has(name)) picks.set(name, { at: +new Date(line.date), id: line.downloadId });
    }
  }

  return { list, pick, lookAt, recall };
}
