// What you picked goes into your library, also when Radarr or Sonarr wouldn't do that by itself.
import { ask } from "./apps.js";
import { kinds, newestPick } from "./copies.js";
import { messagesOf, notBetter } from "./words.js";

const twoWeeks = 14 * 24 * 60 * 60 * 1000;

// You can pick a copy that's smaller than the one you have. It comes in, and then Radarr or Sonarr can say: that's not better, so
// I leave it. And one that Sonarr had before, it forgets. But you picked it. So we do what you'd do by hand in there.
export function makePicked(stack) {
  const tries = new Map(); // how often we tried it, for each download
  const settled = new Set(); // the ones that are in already, or that you didn't pick. So we don't look at those again
  let isBusy = false;

  async function finish() {
    if (isBusy) return; // looking at a big season can take longer than the time between two rounds
    isBusy = true;
    try {
      for (const kind of ["movie", "show"]) if (stack[kinds[kind].type]) await finishAll(kind).catch(() => {});
    } finally {
      isBusy = false;
    }
  }

  async function finishAll(kind) {
    const app = stack[kinds[kind].type];
    const queue = await ask(app, "/api/v3/queue/details");
    const waiting = queue.filter((line) =>
      line.downloadId && /^import(Pending|Blocked)$/.test(line.trackedDownloadState) && messagesOf(line).some((text) => notBetter.test(text)));
    const forgotten = kind === "show" ? await findForgotten(app, queue) : [];
    // The same one again, next month? Then it's a new one, so the date is in its name.
    const todo = new Map([...waiting, ...forgotten].map((line) => [`${line.downloadId} ${line.date ?? line.added}`, line]));
    for (const name of todo.keys()) if (settled.has(name) || tries.get(name) >= 5) todo.delete(name);
    if (!todo.size) return;
    // Still busy with the last one? A big season can take minutes. Ask again now, and it does the rest of it twice.
    const jobs = await ask(app, "/api/v3/command");
    if (jobs.some((job) => job.name === "ManualImport" && ["queued", "started"].includes(job.status))) return;
    for (const [name, line] of todo) {
      const tried = tries.get(name) ?? 0;
      const wanted = await findWanted(app, kind, line);
      if (!wanted.size) settled.add(name);
      else tries.set(name, tried + 1);
      if (wanted.size) await putIn(app, kind, line, wanted);
    }
  }

  // Which episodes should this download still bring? For a movie there's one thing to want, and it has no number.
  // Only what you picked yourself, not too long ago, and nothing that you picked something else for after that.
  async function findWanted(app, kind, line) {
    const { id, history } = kinds[kind];
    const diary = await ask(app, `/api/v3/${history}?${id}=${line[id]}`);
    const isWanted = (episode) => {
      const about = diary.filter((one) => one.episodeId === episode);
      const pick = newestPick(about);
      if (pick?.downloadId !== line.downloadId || Date.now() - new Date(pick.date) > twoWeeks) return false;
      const after = about.filter((one) => new Date(one.date) >= new Date(pick.date));
      // Is it in, did it fail, or did you tell them to leave it? Did you put something in by hand? Then we stay out of it.
      return !after.some((one) => /Imported$|Failed$|Ignored$/.test(one.eventType) && (one.downloadId ?? pick.downloadId) === pick.downloadId);
    };
    return new Set([...new Set(diary.filter((one) => one.downloadId === line.downloadId).map((one) => one.episodeId))].filter(isWanted));
  }

  async function putIn(app, kind, line, wanted) {
    const files = await ask(app, `/api/v3/manualimport?downloadId=${line.downloadId}&filterExistingFiles=false`, { seconds: 120 });
    const mine = files.filter((file) => (kind === "movie" ? file.movie?.id === line.movieId : file.episodes?.length));
    // A movie can come with a "making of". Each file they put in replaces the one before it, so only the biggest one goes.
    const biggest = Map.groupBy(mine.sort((a, b) => b.size - a.size), (file) => file.episodes?.map((one) => one.id).join() ?? "movie");
    const good = [...biggest.values()].map(([first]) => first).filter((file) =>
      file.rejections.every(({ reason }) => notBetter.test(reason)) && (file.episodes ?? [{}]).every((one) => wanted.has(one.id)));
    if (!good.length) return;
    const send = { name: "ManualImport", importMode: "auto", files: good.map((file) => ({ // auto: the way it always does it
      path: file.path, folderName: file.folderName, quality: file.quality, languages: file.languages, releaseGroup: file.releaseGroup,
      indexerFlags: file.indexerFlags, downloadId: line.downloadId,
      ...(kind === "movie" ? { movieId: file.movie.id } : { seriesId: file.series.id, episodeIds: file.episodes.map((one) => one.id), releaseType: file.releaseType }),
    })) };
    await ask(app, "/api/v3/command", { method: "POST", send });
  }

  // Had it before, threw it out, and picked it again? Sonarr thinks that it's done with that one, until it restarts.
  // So these are done in qBittorrent, and not in its queue. Be quick: once one stops seeding, Sonarr throws it out.
  async function findForgotten(sonarr, queue) {
    if (!stack.qbittorrent) return [];
    const { records } = await ask(sonarr, "/api/v3/history?pageSize=200&eventType=1&sortKey=date&sortDirection=descending");
    const known = new Set(queue.map((line) => line.downloadId));
    const picks = records.filter((line) => line.data?.releaseSource === "InteractiveSearch" && !known.has(line.downloadId) && !settled.has(`${line.downloadId} ${line.date}`));
    if (!picks.length) return [];
    const all = await ask(stack.qbittorrent, "/api/v2/torrents/info").catch(() => []);
    const isDone = new Set(all.filter((one) => one.progress === 1 && Date.now() / 1000 - one.completion_on > 10).map((one) => one.hash.toUpperCase()));
    // A season has a line for each episode, and one can be a second later than the next. It's still one download, so the newest line is enough.
    return [...new Map(picks.toReversed().map((line) => [line.downloadId, line])).values()].filter((line) => isDone.has(line.downloadId));
  }

  return finish;
}
