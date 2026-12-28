// What's on the drive, and how you get it off again. Radarr and Sonarr do this the same way, with other words.
import { grabsOf } from "./copies.js";
import { isShow } from "./world.js";

const GB = 1024 ** 3;
const words = {
  radarr: { list: "movie", files: "moviefile", id: "movieId", ids: "movieIds", fileIds: "movieFileIds" },
  sonarr: { list: "series", files: "episodefile", id: "seriesId", ids: "seriesIds", fileIds: "episodeFileIds" },
};

// One download can have more than one movie in it. Then those have the same word behind pack.
export const idOf = (item) => item.pack ?? item.downloadId ?? `PRETEND${item.id}`;

// The files of one movie or show. Every file has an id that says whose it is.
export function filesOf(item) {
  const many = isShow(item) ? item.episodes.reduce((sum, number, i) => sum + (item.seasons.includes(i + 1) ? number : 0), 0) : 1;
  if (item.stage !== "here") return [];
  return Array.from({ length: many - (item.lost ?? 0) }, (_, i) => ({
    id: item.id * 1000 + i,
    size: item.size ?? (isShow(item) ? 1.2 : 8) * GB,
    dateAdded: item.came ?? item.asked,
    quality: { quality: { resolution: item.lines ?? 1080 } },
    sceneName: isShow(item) ? undefined : item.release, // what the copy was called, before it got its new name
  }));
}

export function shelf(world, app) {
  const { list, files, id, ids, fileIds } = words[app];
  const mine = () => world.list.filter((item) => isShow(item) === (app === "sonarr"));
  const line = (item, params) => ({ [id]: item.id, downloadId: idOf(item), ...(params?.get(app === "sonarr" ? "includeSeries" : "includeMovie") === "true" && { [app === "sonarr" ? "series" : "movie"]: { title: item.title } }) });
  return {
    [`GET /api/v3/${files}`]: ({ params }) => [200, mine().filter((item) => item.id === Number(params.get(id))).flatMap(filesOf)],
    [`DELETE /api/v3/${files}/bulk`]: ({ body }) => {
      const no = [500, { message: "Unable to delete movie file" }];
      if (world.locked) return no; // somebody is watching it, and Windows holds on to the file
      if (world.isWindows && torrentsOf(world).some((one) => one.state === "stalledUP")) return no; // and so does qBittorrent
      if (world.letsGoLater?.pop()) return no; // it says it stopped, and it needs a moment more
      if (world.partly) { // it goes one by one, and stops at the one that's open
        for (const item of mine()) item.lost = world.partly;
        return no;
      }
      for (const item of mine()) {
        if (body[fileIds].some((one) => Math.floor(one / 1000) === item.id)) Object.assign(item, { stage: "looking", leftover: true });
      }
      return [200, {}];
    },
    [`GET /api/v3/history/${list}`]: ({ params }) => [200, mine().filter((item) => item.id === Number(params.get(id)) && !item.byHand).flatMap((item) => [line(item), { [id]: item.id, eventType: "movieFileDeleted" }, line(item), ...grabsOf(item), ...(item.diary ?? [])])],
    "GET /api/v3/history": ({ params }) => [200, { records: mine().filter((item) => !params.has("downloadId") || idOf(item) === params.get("downloadId")).flatMap((item) => (params.get("sortKey") ? grabsOf(item) : Array(isShow(item) ? 12 : 1).fill(line(item, params)))).slice(0, params.get("pageSize") ?? 10) }],
    "GET /api/v3/config/mediamanagement": () => [200, { recycleBin: world.setup[app].bin ?? "" }],
    [`DELETE /api/v3/${list}/:id`]: ({ id: number, params }) => {
      world.removed = { ...mine().find((item) => item.id === number), withFolder: params.get("deleteFiles") === "true", excluded: params.has(app === "radarr" ? "addImportExclusion" : "addImportListExclusion") };
      world.list = world.list.filter((item) => item.id !== number);
      return [200, {}];
    },
  };
}

// What's in qBittorrent once it's done coming in. It stays there, because it shares it with others.
export function torrentsOf(world) {
  const all = new Map(world.others.map((one) => [one.hash, one])); // yours, that Radarr knows nothing about
  for (const item of world.list) {
    if (item.stage !== "here" && !item.leftover) continue;
    const hash = idOf(item).toLowerCase();
    if (world.thrownOut.includes(hash) || (item.stage === "here" && isCleanedUp(world, item))) continue;
    const isStopped = world.stopped.includes(hash);
    const upspeed = isStopped ? 0 : Math.min((item.id % 3) * 700 * 1024, world.network.up_limit || Infinity); // some are busier than others
    const name = `${item.title.replaceAll(" ", ".")}.1080p.WEB-DL`;
    all.set(hash, { hash, name, upspeed, uploaded: (item.id % 4) * 1.3 * GB, state: isStopped ? "stoppedUP" : "stalledUP", ratio_limit: item.goal ?? -2, seeding_time_limit: -2, inactive_seeding_time_limit: -2 });
  }
  return [...all.values()];
}

// Seeding stops after 5 minutes? These have been here longer. So Radarr or Sonarr takes them out, as long as that box is on.
function isCleanedUp({ network, setup }, item) {
  const { links } = setup[isShow(item) ? "sonarr" : "radarr"];
  const isOff = links.some((one) => one.implementation === "QBittorrent" && one.removeCompletedDownloads === false);
  return network.max_seeding_time_enabled && network.max_seeding_time <= 5 && !isOff;
}

export function seeds(world) {
  const hashes = (body) => body.hashes.split("|");
  return {
    "GET /api/v2/transfer/speedLimitsMode": () => [200, world.turtle ? 1 : 0],
    "POST /api/v2/torrents/stop": ({ body }) => [200, void world.stopped.push(...hashes(body))],
    "POST /api/v2/torrents/start": ({ body }) => [200, void (world.stopped = world.stopped.filter((one) => !hashes(body).includes(one)))],
    "POST /api/v2/torrents/delete": ({ body }) => {
      if (body.deleteFiles === "true") world.thrownOut.push(...hashes(body));
      return [200];
    },
  };
}
