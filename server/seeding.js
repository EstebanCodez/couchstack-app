// Sharing what you downloaded with others: when it stops, and going slow while somebody's watching.
import { setTimeout as wait } from "node:timers/promises";
import { ask, Problem } from "./apps.js";
import { findLink, links } from "./links.js";
import { inBytes } from "./words.js";

const day = 24 * 60; // qBittorrent counts in minutes
// What you can pick. Under each name is how long, or how much: 1 means you gave as much as you got.
const stops = { soon: { time: 5 }, never: {}, day: { time: day }, week: { time: 7 * day }, twoWeeks: { time: 14 * day }, month: { time: 30 * day }, even: { ratio: 1 } };
const slow = 100 * 1024; // bytes a second. Nearly nothing for your line, and enough to stay polite

// settings is what's in seeding.json: goSlow is your choice, and before is your own speed while we've slowed it down.
export function makeSeeding({ stack, settings, save }) {
  // Only one of these at a time. Or else one gives your speed back while the other takes it away.
  let isClosing = false;
  let last = Promise.resolve();
  const inTurn = (work) => (last = last.catch(() => {}).then(work));

  async function read() {
    const qbittorrent = need(stack);
    const [torrents, limits, turtle, names] = await Promise.all([
      ask(qbittorrent, "/api/v2/torrents/info"),
      ask(qbittorrent, "/api/v2/app/preferences"),
      ask(qbittorrent, "/api/v2/transfer/speedLimitsMode"), // 1 means: it goes by its other limits now, the ones behind the turtle
      findNames(stack),
    ]);
    const sharing = torrents.filter(isSeeding).sort((a, b) => b.uploaded - a.uploaded);
    return {
      stop: whichStop(limits),
      goSlow: settings.goSlow,
      isSlow: settings.before !== null && limits.up_limit === slow && Number(turtle) === 0,
      knowsJellyfin: Boolean(stack.jellyfin),
      speed: inSpeed(sharing.reduce((sum, one) => sum + one.upspeed, 0)),
      ownRules: sharing.filter(hasOwnRule).length,
      list: sharing.map((one) => ({ title: names.get(one.hash) ?? one.name.replace(/[._]/g, " "), gave: one.uploaded ? inBytes(one.uploaded) : null })),
    };
  }

  // Somebody's watching? Then slow down. Nobody? Then you get your own speed back.
  // Jellyfin can take long to answer, so ask it before it's our turn. Or else quitting has to wait for that too.
  async function look() {
    const { qbittorrent, jellyfin } = stack;
    if (!qbittorrent || (!settings.goSlow && settings.before === null)) return;
    const isWatched = settings.goSlow && jellyfin && (await isSomebodyWatching(jellyfin).catch(() => false));
    await inTurn(isWatched ? slowDown : giveBack);
  }

  async function slowDown() {
    if (isClosing || !settings.goSlow || settings.before !== null) return; // the last one means it's slow already
    const { up_limit: speed } = await ask(stack.qbittorrent, "/api/v2/app/preferences");
    if (speed && speed <= slow) return; // yours is slower than ours, and 0 means no limit
    // First on your drive, and then in qBittorrent. Does the power go out in between? Then we still know what it was.
    await remember({ before: speed });
    await setSpeed(slow);
  }

  async function giveBack() {
    if (settings.before === null || !stack.qbittorrent) return;
    const { up_limit: speed } = await ask(stack.qbittorrent, "/api/v2/app/preferences");
    if (speed === slow) await setSpeed(settings.before); // something else? Then you changed it yourself, and we leave it
    await remember({ before: null });
  }

  // A drive can be full. Then it isn't saved, so it doesn't count.
  async function remember(news) {
    const old = { ...settings };
    Object.assign(settings, news);
    try {
      await save();
    } catch (error) {
      Object.assign(settings, old);
      throw error;
    }
  }

  const setSpeed = (speed) => change(stack.qbittorrent, { up_limit: speed });

  async function pick({ stop, goSlow }) {
    if (stop !== undefined) {
      if (!Object.hasOwn(stops, stop)) throw new Problem("That setting isn't available. Reload this page.", 400);
      const { time, ratio } = stops[stop];
      if (stop !== "never") await cleanUpAfter(stack);
      await change(need(stack), {
        max_seeding_time_enabled: Boolean(time), max_seeding_time: time ?? -1,
        max_ratio_enabled: Boolean(ratio), max_ratio: ratio ?? -1,
        max_inactive_seeding_time_enabled: false, max_inactive_seeding_time: -1,
        max_ratio_act: 0, // 0 means: only stop. The others throw things away
      });
    }
    if (goSlow !== undefined) {
      await ask(need(stack), "/api/v2/app/preferences"); // qBittorrent is closed? Then stop here, and nothing changed
      await remember({ goSlow: Boolean(goSlow) });
      await look();
    }
    return read();
  }

  return {
    look,
    giveBack: () => inTurn(giveBack),
    // Quitting never takes longer than three seconds. Didn't it work? Then you get your speed back the next time it opens.
    close() {
      isClosing = true;
      return Promise.race([inTurn(giveBack).catch(() => {}), wait(3000)]);
    },
    jobs: {
      "GET /api/seeding": () => read(),
      "POST /api/seeding": ({ body }) => pick(body),
    },
  };
}

function need({ qbittorrent }) {
  if (!qbittorrent) throw new Problem("qBittorrent isn't connected yet. Do that first, under Apps.", 400);
  return qbittorrent;
}

// When seeding stops, Radarr and Sonarr take the download out of qBittorrent, with its files. Only when it's safe in your library.
// They do that by themselves, unless somebody switched it off. So this switches it on again. First look at both, then change.
async function cleanUpAfter(stack) {
  await ask(need(stack), "/api/v2/app/preferences"); // qBittorrent is closed? Then stop here, and nothing changed
  const ours = links.filter((link) => link.to === "qbittorrent" && stack[link.from]);
  const forms = await Promise.all(ours.map((link) => findLink(stack, link)));
  for (const [i, form] of forms.entries()) {
    if (form?.removeCompletedDownloads !== false) continue;
    const send = { ...form, removeCompletedDownloads: true };
    await ask(stack[ours[i].from], `${ours[i].list}/${form.id}?forceSave=true`, { method: "PUT", send });
  }
}

const change = (qbittorrent, wanted) =>
  ask(qbittorrent, "/api/v2/app/setPreferences", { method: "POST", form: { json: JSON.stringify(wanted) } });

export const isSeeding = ({ state }) => /^(uploading|stalledUP|forcedUP|queuedUP)$/.test(state);

// Radarr and Sonarr can give a download a rule of its own, and so can you. -2 means it has none.
const hasOwnRule = (one) => [one.ratio_limit, one.seeding_time_limit, one.inactive_seeding_time_limit].some((limit) => (limit ?? -2) !== -2);

// Which of ours is it? You can have something else in there too, that you picked yourself. That one stays until you pick another.
function whichStop(limits) {
  const time = limits.max_seeding_time_enabled ? limits.max_seeding_time : undefined;
  const ratio = limits.max_ratio_enabled ? limits.max_ratio : undefined;
  if (limits.max_inactive_seeding_time_enabled) return "own";
  if ((time ?? ratio) !== undefined && limits.max_ratio_act !== 0) return "own"; // it does more than stop
  return Object.keys(stops).find((name) => stops[name].time === time && stops[name].ratio === ratio) ?? "own";
}

const inSpeed = (bytes) => (bytes < 1024 ** 2 ? `${Math.round(bytes / 1024)} KB` : inBytes(bytes));

// Paused doesn't count. Or else a phone that fell asleep halfway keeps it slow all night.
async function isSomebodyWatching(jellyfin) {
  const sessions = await ask(jellyfin, "/Sessions", { seconds: 4 });
  return sessions.some(({ NowPlayingItem, PlayState }) => NowPlayingItem?.MediaType === "Video" && !PlayState?.IsPaused);
}

// A download has a name like Nosferatu.1922.1080p. Radarr and Sonarr know what it is.
async function findNames({ radarr, sonarr }) {
  const names = new Map();
  const readDiary = async (app, more, part) => {
    if (!app) return;
    const { records } = await ask(app, `/api/v3/history?pageSize=1000&eventType=1&${more}=true`); // 1 means: found one, and started it
    for (const line of records) if (line.downloadId && line[part]) names.set(line.downloadId.toLowerCase(), line[part].title);
  };
  await Promise.allSettled([readDiary(radarr, "includeMovie", "movie"), readDiary(sonarr, "includeSeries", "series")]);
  return names;
}
