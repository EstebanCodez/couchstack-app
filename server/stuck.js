// Radarr and Sonarr pick a copy, and sometimes nobody shares that one anymore. They wait for it, and that can take forever.
// So this looks once a minute how far everything is. Nothing came in for hours? Then they get told that it didn't work, and they pick
// another one. That's what you'd do by hand.
import { ask } from "./apps.js";
import { isGood, kinds } from "./copies.js";

const anHour = 60; // it counts in minutes, because it looks once a minute
const aDay = 24 * anHour;
const most = 3; // that many other copies, and still nothing comes in? Then it isn't the copy
// More than half of it is in? Then it would be a waste to start over, so that one gets more time.
const patience = ({ progress }) => (progress > 0.5 ? aDay : 3 * anHour);

// It only gets asked when your VPN is on and qBittorrent can reach others. So a minute without your VPN doesn't count, and neither
// does one when your PC sleeps.
export function makeStuck({ stack, inTurn, tell = () => {} }) {
  const waits = new Map(); // for each download: how much was in, and how many minutes ago something came in
  let tried = 0; // how many other copies we asked for since something came in
  let isBusy = false;

  return async function lookForStuck() {
    if (isBusy) return; // asking all your sites can take minutes
    isBusy = true;
    try {
      const going = (await ask(stack.qbittorrent, "/api/v2/torrents/info")).filter(isWaiting);
      const before = new Map(waits);
      waits.clear();
      for (const one of going) {
        const last = before.get(one.hash);
        const isSame = last?.soFar === soFar(one);
        if (!isSame && one.progress > 0) tried = 0; // something comes in, so your internet is fine
        waits.set(one.hash, isSame ? { ...last, minutes: last.minutes + 1 } : { soFar: soFar(one), minutes: 0, next: patience(one) });
      }
      const late = going.find(({ hash }) => waits.get(hash).minutes >= waits.get(hash).next); // one at a time
      if (!late || tried >= most) return;
      const mine = waits.get(late.hash);
      mine.next = mine.minutes + anHour; // something goes wrong now? Then it tries again in an hour
      if (!(await swap(late))) mine.next = mine.minutes + aDay; // nothing better? Then somebody can still come back with this one
    } finally {
      isBusy = false;
    }
  };

  // Gives back true when they're getting another one.
  async function swap(torrent) {
    const id = torrent.hash.toUpperCase();
    for (const words of Object.values(kinds)) {
      const app = stack[words.type];
      const lines = app ? linesOf(await ask(app, "/api/v3/queue/details"), id) : [];
      if (lines.length) return swapIn(app, words, lines, torrent);
    }
    return false; // nobody knows it, so you put it in qBittorrent yourself
  }

  async function swapIn(app, words, lines, torrent) {
    const id = lines[0].downloadId;
    const [{ autoRedownloadFailed }, all, diary] = await Promise.all([
      ask(app, "/api/v3/config/downloadclient"),
      ask(app, `/api/v3/${words.list}`),
      ask(app, `/api/v3/${words.history}?${words.id}=${lines[0][words.id]}`),
    ]);
    const item = all.find((one) => one.id === lines[0][words.id]);
    const grabs = diary.filter((one) => one.eventType === "grabbed" && one.downloadId === id);
    // Did you pick this one by hand? Then it's up to you. And with "Redownload Failed" off, they wouldn't get another one.
    const isYours = !grabs.length || grabs.some((one) => one.data?.releaseSource === "InteractiveSearch");
    const isShared = lines.some((line) => line[words.id] !== item?.id); // two movies in one download
    if (!item?.monitored || !autoRedownloadFailed || isYours || isShared) return false;

    // Is there another one at all? Or else you'd have nothing.
    const found = await ask(app, `/api/v3/release?${await whatOf(app, words, lines)}`, { seconds: 240 });
    const names = [torrent.name, ...lines.map((line) => line.title), ...grabs.map((one) => one.sourceTitle)];
    const isNeeded = ({ mappedEpisodeInfo: episodes }) => !episodes || episodes.some((one) => lines.some((line) => line.episodeId === one.id));
    if (!found.some((one) => isGood(one, { words, item }) && isNeeded(one) && !names.includes(one.title))) return false;

    return inTurn(`${words.type === "radarr" ? "movie" : "show"} ${item[words.number]}`, async () => {
      // Those sites took a while. Did something come in after all, or did you do something with it yourself?
      const now = (await ask(stack.qbittorrent, "/api/v2/torrents/info")).find((one) => one.hash === torrent.hash);
      const [line] = linesOf(await ask(app, "/api/v3/queue/details"), id);
      if (!line || !now || !isWaiting(now) || soFar(now) !== soFar(torrent)) return true;
      // blocklist: not this one again. skipRedownload=false: and look for another one right away.
      await ask(app, `/api/v3/queue/${line.id}?removeFromClient=true&blocklist=true&skipRedownload=false`, { method: "DELETE" });
      tried++;
      tell(`${item.title} gets another copy`, `Nobody is sharing the last one anymore, so ${app.name} looks for another one.`, { isQuiet: true });
      return true;
    });
  }
}

// Not the ones that you stopped, or that you told to go first.
const isWaiting = ({ state }) => ["stalledDL", "metaDL", "downloading"].includes(state);
const soFar = ({ state, completed, progress }) => `${state === "metaDL"} ${completed ?? progress}`;
const linesOf = (queue, id) => queue.filter((line) => line.downloadId === id && line.trackedDownloadState === "downloading");

// What to ask the sites for: a movie, one episode, or a whole season.
async function whatOf(app, words, lines) {
  const id = lines[0][words.id];
  const episodes = new Set(lines.map((line) => line.episodeId));
  if (words.type === "radarr") return `movieId=${id}`;
  if (episodes.size === 1) return `episodeId=${lines[0].episodeId}`;
  const all = await ask(app, `/api/v3/episode?seriesId=${id}`);
  return `seriesId=${id}&seasonNumber=${all.find((one) => episodes.has(one.id)).seasonNumber}`;
}
