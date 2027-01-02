// Shows. Like radarr.js, with one extra question: which seasons?
import { ask, Problem } from "./apps.js";
import { folderName } from "./jellyfin.js";
import { findSearches, hasJustStarted, latest, pickFolder, pickProfile, posterOf } from "./radarr.js";
import { checkRoom } from "./room.js";
import { until } from "./wait.js";
import { describe } from "./words.js";

const searchNow = true; // false: put it on the list and do nothing else

export async function findShows(sonarr, words) {
  const shows = await ask(sonarr, `/api/v3/series/lookup?term=${encodeURIComponent(words)}`);
  return shows.map((show) => ({
    kind: "show",
    number: show.tvdbId,
    title: show.title,
    year: show.year || null,
    poster: posterOf(show),
    seasons: realSeasons(show).length,
  }));
}

// For the window where you pick: every season, and whether you asked for it already.
export async function listSeasons(sonarr, number) {
  const mine = await myShow(sonarr, number);
  const show = mine ?? (await lookUp(sonarr, number));
  const off = mine ? await findOff(sonarr, mine) : [];
  // Is the whole show switched off in Sonarr, or every episode of a season? Then nobody looks for it, and you can ask again.
  const isOff = ({ seasonNumber, statistics: all }) =>
    !mine.monitored || (all?.totalEpisodeCount > 0 && off.filter((one) => one.seasonNumber === seasonNumber).length === all.totalEpisodeCount);
  return realSeasons(show).map((season) => ({
    number: season.seasonNumber,
    asked: Boolean(mine) && season.monitored && (isHere(season) || !isOff(season)),
  }));
}

// How long one episode plays. Doesn't Sonarr know? Then it's something like this.
const minutesOf = (show) => show.runtime || 45;

export async function addShow(sonarr, number, seasonNumbers) {
  if (!seasonNumbers?.length) throw new Problem("Pick at least one season.", 400);

  // Put it on the list quietly. Only then does Sonarr find out how many episodes there are.
  let show = await myShow(sonarr, number);
  const isNew = !show;
  if (isNew) show = await putOnList(sonarr, number);
  show = await waitForEpisodes(sonarr, show.id);

  const picked = show.seasons.filter((season) => seasonNumbers.includes(season.seasonNumber));
  const missing = ({ totalEpisodeCount: all = 0, episodeFileCount: files = 0 } = {}) => Math.max(0, all - files); // you can have some already
  const episodes = picked.reduce((sum, season) => sum + missing(season.statistics), 0);
  try {
    await checkRoom(sonarr, show, episodes * minutesOf(show), picked.length > 1);
  } catch (problem) {
    if (isNew) await ask(sonarr, `/api/v3/series/${show.id}`, { method: "DELETE" }); // take it off again
    throw problem;
  }
  if (!searchNow) return;

  // Was the whole show off? Then the window said you didn't ask for its seasons yet. So only the ones you pick go on.
  for (const season of show.seasons) if (!show.monitored && !isHere(season)) season.monitored = false;
  show.monitored = true;
  for (const season of picked) season.monitored = true;
  await ask(sonarr, `/api/v3/series/${show.id}`, { method: "PUT", send: show });
  // A season that was on already leaves its episodes the way they are. Are some of those off? Then they go on one by one.
  const off = (await findOff(sonarr, show)).filter((one) => seasonNumbers.includes(one.seasonNumber));
  const switchOn = { episodeIds: off.map((one) => one.id), monitored: true };
  if (off.length) await ask(sonarr, "/api/v3/episode/monitor", { method: "PUT", send: switchOn });
  // More than one season? Then it's one search for the whole show. Sonarr does three jobs at a time, and with a search
  // for each season, your next show has to wait in line. But that one also gets seasons that were on already, and nobody asked for
  // those now. Are there any, with episodes missing? Then each season you picked gets a search of its own.
  const isMore = show.seasons.some((season) => season.seasonNumber > 0 && season.monitored && !picked.includes(season) && missing(season.statistics));
  const each = picked.map(({ seasonNumber }) => ({ name: "SeasonSearch", seasonNumber }));
  const jobs = picked.length === 1 || isMore ? each : [{ name: "SeriesSearch" }];
  for (const job of jobs) await ask(sonarr, "/api/v3/command", { method: "POST", send: { ...job, seriesId: show.id } });
}

// How many episodes a show had before what's coming in now. Your phone asks too, and then it has to get the same number.
const before = new Map();

export async function listShows(sonarr, { downloads, paused }) {
  const lately = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString(); // two weeks ago
  const [shows, queue, health, searches, missing, arrived, justStarted] = await Promise.all([
    ask(sonarr, "/api/v3/series"),
    ask(sonarr, "/api/v3/queue/details"),
    ask(sonarr, "/api/v3/health"),
    findSearches(sonarr),
    ask(sonarr, "/api/v3/wanted/missing?pageSize=1000&sortKey=episodes.lastSearchTime&sortDirection=descending"),
    ask(sonarr, `/api/v3/history/since?eventType=downloadFolderImported&date=${lately}`),
    hasJustStarted(sonarr),
  ]);
  const undated = await findUndated(sonarr, shows);
  return shows.map((show) => {
    const seasons = realSeasons(show).filter((season) => season.monitored);
    // Only the seasons you picked count, or else the whole show. A show you added a second ago has no numbers yet.
    const count = (what) => (seasons.length ? seasons : [show]).reduce((sum, one) => sum + (one.statistics?.[what] ?? 0), 0);
    const asked = count("episodeCount") + undated.filter((one) => one.seriesId === show.id).length; // the ones that are out
    const here = count("episodeFileCount"); // the ones you have
    const lines = queue.filter((line) => line.seriesId === show.id);
    const looked = latest(...[...missing.records, ...undated].filter((one) => one.seriesId === show.id).map((one) => one.lastSearchTime));
    const isSearching = searches.get(show.id)?.isBusy;
    const coming = Math.max(1, lines.filter((line) => line.downloadId).length); // a line for each episode
    const key = `${sonarr.address} ${show.id}`;
    const ids = lines.map((line) => line.downloadId).filter(Boolean);
    const last = before.get(key);
    if (!lines.length && !isSearching) before.delete(key);
    // Other downloads than the last time somebody looked? Then that one is over, and it starts again.
    else if (!last || (!isSearching && !ids.some((id) => last.ids.has(id)))) before.set(key, { here, ids: new Set(ids) });
    else for (const id of ids) last.ids.add(id);
    const how = describe({
      app: sonarr.name,
      here: asked > 0 && here >= asked,
      lines,
      health,
      wanted: show.monitored && (asked > 0 || (seasons.length > 0 && !show.ended)),
      out: asked > 0,
      searching: isSearching,
      justStarted,
      looked,
      added: show.added,
      downloads,
      paused,
    });
    const toCome = Math.max(coming, lines.length, isSearching ? asked - here : 0); // is it still searching? Then it can find them all
    if (toCome > lines.length && how.state === "downloading") how.left = "Sonarr is still looking for more episodes."; // so nobody knows how long
    if (here > 0 && here < asked) how.words = `${here} of ${asked} episodes are here. ${how.words}`;
    if (how.state === "ready" && !how.second && show.monitored && seasons.some(hasMore)) how.words = "Everything that's out is here. New episodes download automatically.";
    return {
      kind: "show",
      number: show.tvdbId,
      title: show.title + seasonWords(seasons),
      folder: folderName(show.path),
      poster: posterOf(show),
      asked: latest(show.added, looked, searches.get(show.id)?.since),
      found: latest(...lines.map((line) => line.added)),
      episodes: { done: how.second ? 0 : Math.max(0, here - (before.get(key)?.here ?? here)), coming, missing: toCome }, // for the bar
      came: latest(...arrived.filter((one) => one.seriesId === show.id).map((one) => one.date)),
      ...how,
    };
  });
}

export async function lookForShow(sonarr, number) {
  const show = await myShow(sonarr, number);
  if (!show) throw new Problem("That show isn't on your list.", 400);
  // Only what's out and not here yet. Some old episodes have no date, and it looks for those too.
  const { episodeCount = 0, episodeFileCount = 0 } = show.statistics ?? {};
  const undated = await findUndated(sonarr, [show]);
  await checkRoom(sonarr, show, (episodeCount - episodeFileCount + undated.length) * minutesOf(show));
  await ask(sonarr, "/api/v3/command", { method: "POST", send: { name: "SeriesSearch", seriesId: show.id } });
}

// Season 0 is Sonarr's drawer for extras.
const realSeasons = (show) => show.seasons.filter((season) => season.seasonNumber > 0);

// Is there an episode still to come? Then Sonarr says when. And a brand-new season has no numbers at all.
const hasMore = ({ statistics: all }) => !all || all.nextAiring;

// Some old episodes have no date. Sonarr does look for those, but it only counts the ones you have. So ask for the rest.
const isUndated = ({ monitored, statistics: all }) => monitored && all?.episodeCount < all?.totalEpisodeCount;

async function findUndated(sonarr, shows) {
  const odd = shows.filter((show) => show.ended && show.monitored && realSeasons(show).some(isUndated));
  const lists = await Promise.all(odd.map((show) => ask(sonarr, `/api/v3/episode?seriesId=${show.id}`)));
  return lists.flat().filter((one) => one.seasonNumber > 0 && one.monitored && !one.airDateUtc && !one.hasFile);
}

function seasonWords(seasons) {
  if (!seasons.length) return "";
  const [first, last] = [seasons[0].seasonNumber, seasons.at(-1).seasonNumber];
  // Thirty seasons in a row? Then "1 to 30" says enough.
  if (seasons.length > 2 && last - first === seasons.length - 1) return `, seasons ${first} to ${last}`;
  const numbers = seasons.map((season) => String(season.seasonNumber));
  return `, season${numbers.length > 1 ? "s" : ""} ${new Intl.ListFormat("en").format(numbers)}`;
}

// Do you have every episode, with none still to come?
const isHere = ({ statistics: all }) => all?.episodeFileCount > 0 && all.episodeFileCount >= all.episodeCount && !all.nextAiring;

// The episodes that are switched off. Sonarr can do that by itself when you throw a season away, and then the season stays on.
async function findOff(sonarr, show) {
  const episodes = await ask(sonarr, `/api/v3/episode?seriesId=${show.id}`);
  return episodes.filter((one) => !one.monitored);
}

async function myShow(sonarr, number) {
  const [show] = await ask(sonarr, `/api/v3/series?tvdbId=${number}`);
  return show;
}

async function lookUp(sonarr, number) {
  const [show] = await ask(sonarr, `/api/v3/series/lookup?term=tvdb:${number}`);
  if (!show) throw new Problem("Sonarr can't find that show.", 400);
  return show;
}

async function putOnList(sonarr, number) {
  const [show, folder, profile] = await Promise.all([lookUp(sonarr, number), pickFolder(sonarr), pickProfile(sonarr)]);
  return ask(sonarr, "/api/v3/series", {
    method: "POST",
    send: {
      tvdbId: number,
      title: show.title,
      qualityProfileId: profile.id,
      rootFolderPath: folder.path,
      seriesType: show.seriesType, // a show with a new one every day goes by date
      seasonFolder: true,
      monitored: false,
      monitorNewItems: "none", // a season that comes out next year stays off, until you pick it
      addOptions: { monitor: "none" },
    },
  });
}

// Sonarr says yes before it knows the episodes. Once it does, it follows the note in addOptions, and throws that away.
// Pick your seasons before that, and Sonarr switches them off again. So wait until the note is gone.
async function waitForEpisodes(sonarr, id) {
  const show = await until(async () => {
    const now = await ask(sonarr, `/api/v3/series/${id}`);
    return !now.addOptions && now;
  }, 20);
  if (!show) throw new Problem("Sonarr is still looking up the episodes. Try again in a minute.", 504);
  return show;
}
