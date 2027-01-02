// A finished download can stay behind, with all its files. Sonarr got a season that misses an episode, and waits for the rest. Or you
// have a better copy already, and Radarr doesn't want this one. Nobody cleans that up. And as long as it's there, Sonarr says no to
// every other copy of the episode that's missing, because it thinks that one is still coming.
import { ask } from "./apps.js";
import { kinds } from "./copies.js";
import { hasOthers, plain } from "./library.js";
import { findLink, links } from "./links.js";
import { notBetter, nothingMissing } from "./words.js";

// Once a minute. Is there something we don't know? Then the download stays. A full drive is annoying, and a lost movie is worse.
export function makeLeftovers({ stack, inTurn }) {
  let seen = new Set(); // where nothing was left in, a minute ago

  return async function clearLeftovers() {
    if (!stack.qbittorrent) return;
    const before = seen;
    seen = new Set();
    for (const kind of Object.keys(kinds)) await lookAll(kind, before).catch(() => {}); // is one of the two closed? Then the other still goes
  };

  async function lookAll(kind, before) {
    const words = kinds[kind];
    const app = stack[words.type];
    if (!app) return;
    for (const [id, { lines }] of await findOver(app)) {
      seen.add(id);
      if (!before.has(id)) continue; // twice in a row, because it can still be busy with it
      const item = await findItem(app, words, lines);
      if (item) await inTurn(`${kind} ${item[words.number]}`, () => clear(app, words, id));
    }
  }

  // This had to wait for its turn, and you can have changed something in the meantime. So it asks everything again.
  async function clear(app, words, id) {
    const over = (await findOver(app)).get(id);
    const item = over && (await findItem(app, words, over.lines));
    const missing = item && (await findMissing({ app, words, item }, over));
    if (!missing) return;
    // removeFromClient: out of qBittorrent, with its files. blocklist: not this one again. And is something still missing? Then they
    // look for that right away.
    const how = `removeFromClient=true&blocklist=true&skipRedownload=${!missing.length}`;
    await ask(app, `/api/v3/queue/${over.lines[0].id}?${how}`, { method: "DELETE" });
  }

  // Finished, shared for as long as you want, and with nothing in it that can still go to your library.
  async function findOver(app) {
    const [queue, torrents] = await Promise.all([ask(app, "/api/v3/queue/details"), ask(stack.qbittorrent, "/api/v2/torrents/info")]);
    const shared = new Map(torrents.filter(isShared).map((one) => [one.hash.toUpperCase(), one]));
    const groups = [...Map.groupBy(queue, (line) => line.downloadId)]; // a season has a line for each episode
    return new Map(groups.filter(([id, lines]) => shared.has(id) && lines.every(isOver)).map(([id, lines]) => [id, { lines, torrent: shared.get(id) }]));
  }

  // The episodes that you still don't have. Or null, when this download has to stay.
  async function findMissing({ app, words, item }, { lines, torrent }) {
    const [link, roots, diary] = await Promise.all([
      findLink(stack, links.find((one) => one.from === words.type && one.to === "qbittorrent")),
      ask(app, "/api/v3/rootfolder"),
      ask(app, `/api/v3/${words.history}?${words.id}=${item.id}`),
    ]);
    if (link?.removeCompletedDownloads === false) return null; // you told them to leave finished downloads alone
    const place = plain(torrent.content_path);
    if (plain(item.path).startsWith(place) || roots.some(({ path }) => place.startsWith(plain(path)))) return null; // that's your library itself
    if (await hasOthers({ app, words, item }, torrent)) return null; // there's another movie in it too
    const [grab] = diary.filter((one) => one.eventType === "grabbed" && one.downloadId === lines[0].downloadId).sort((a, b) => new Date(b.date) - new Date(a.date));
    const isRefused = lines.some((line) => textsOf(line).some((text) => notBetter.test(text)));
    if (!grab || (isRefused && grab.data?.releaseSource === "InteractiveSearch")) return null; // you picked it by hand, and it didn't go in

    if (words.type === "radarr") return item.hasFile ? [] : null;
    const ids = new Set(lines.map((line) => line.episodeId));
    const episodes = (await ask(app, `/api/v3/episode?seriesId=${item.id}`)).filter((one) => ids.has(one.id));
    if (!episodes.some((one) => one.hasFile)) return null; // nothing of it is here. Then something else is wrong, and your page says what
    return episodes.filter((one) => !one.hasFile && one.monitored && item.monitored);
  }
}

const findItem = async (app, words, lines) => (await ask(app, `/api/v3/${words.list}`)).find((one) => lines.every((line) => line[words.id] === one.id));

// Did you stop it yourself? Then it isn't done sharing. -1 means that there's no limit.
const isShared = ({ state, progress, seeding_time: seconds, max_seeding_time: minutes, ratio, max_ratio: most }) =>
  progress === 1 && /^(stopped|paused)UP$/.test(state) && ((minutes >= 0 && seconds >= minutes * 60) || (most >= 0 && ratio >= most));

// Every file in it gets a line from Radarr or Sonarr. Only when all of them say that it's in, or that yours is as good, it's over.
const textsOf = (line) => (line.statusMessages ?? []).flatMap(({ title, messages }) => (messages.length ? messages : [title]));
const isOver = (line) => {
  const texts = textsOf(line);
  return /^import(Pending|Blocked)$/.test(line.trackedDownloadState) && texts.length > 0 && texts.every((text) => notBetter.test(text) || nothingMissing.test(text) || text === "Sample");
};
