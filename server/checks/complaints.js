// Radarr, Sonarr and Prowlarr keep a list of what bothers them. What's on it that we didn't check ourselves?
import { ask, Problem, withoutKeys } from "../apps.js";
import { until } from "../wait.js";

// Their own words are hard to read, so here are ours: what's wrong, why that matters, and the steps. The names on the left
// are what the app calls each problem. Only allDown is one of ours.
const known = {
  RemotePathMappingCheck: [
    "APP can't see the folder where qBittorrent puts its downloads.",
    "So finished downloads never get to your library.",
    "In qBittorrent, open Tools > Options > Downloads, and look at Default Save Path. Is that folder gone? Make it again, with the same name.",
    "Is it there, and does it start with C:\\Users? APP often can't look in there. Make a folder like C:\\data\\downloads, and pick that one.",
    "Is qBittorrent in the VPN box? Then leave that path alone, and look at Remote Path Mappings in APP, under Settings > Download Clients.",
  ],
  DownloadClientRootFolderCheck: [
    "Downloads land right in APP's own folder.",
    "It needs two: one where downloads come in, and one for what's finished.",
    "In APP, open Settings > Media Management. Its own folder is at the bottom, under Root Folders.",
    "In qBittorrent, open Tools > Options > Downloads. At Default Save Path, pick a folder that isn't inside that one.",
  ],
  ImportMechanismCheck: [
    "APP doesn't pick up finished downloads.",
    "They come in, and they never get to your library.",
    "In APP, open Settings > Download Clients, and click Show Advanced at the top.",
    "Under Completed Download Handling, check the Enable box. Then click Save Changes.",
  ],
  DownloadClientRemovesCompletedDownloadsCheck: [
    "qBittorrent throws downloads away when they're finished.",
    "APP may be too late to pick them up.",
    "In qBittorrent, open Tools > Options > BitTorrent, and set Seeding Limits to Stop torrent.",
  ],
  DownloadClientCheck: ["APP can't download anything.", "It has no program for that, or that one is closed.", "Look in APP, under Settings > Download Clients."],
  IndexerSearchCheck: ["APP has no sites to search.", "Without one, nothing you add can be found.", "Add one in Prowlarr, or in APP under Settings > Indexers. Which ones is up to you."],
  IndexerNoDefinitionCheck: [
    "APP dropped a site that you use.",
    "APP says: SAYS The site can be gone, or not safe anymore. You may still get files from it, so delete it.",
    "In APP, open Indexers and click that site. Then click Delete.",
    "Do Radarr and Sonarr still have it, under Settings > Indexers? Then delete it there too.",
  ],
  allDown: ["None of your search sites answer APP.", "So it can't find anything right now. Is your internet on? Then it's probably them. It keeps trying by itself, so look again tomorrow."],
  IndexerStatusCheck: ["Some search sites don't answer APP.", "It keeps trying by itself. Look again tomorrow."],
  IndexerLongTermStatusCheck: ["Some search sites haven't answered APP for hours.", "The sites may be having problems. That often passes.", "Look at them in Prowlarr, under Indexers."],
};
// Some of your sites are down? Then it's a warning, and the others still work. When it's all of them, it's an error.
const isDown = ({ source }) => ["IndexerStatusCheck", "IndexerLongTermStatusCheck"].includes(source);
const canWait = (one) => isDown(one) && one.type === "warning";
const wordsFor = (one) => known[isDown(one) && !canWait(one) ? "allDown" : one.source];

// News, or things the other checks look at already.
const skip = [
  "UpdateCheck", "AllowedHostsCheck", "RemovedMovieCheck", "RemovedSeriesCheck",
  "RootFolderCheck", "MovieCollectionRootFolderCheck",
];

// These too, but only when we know the app they're about. Don't you have Prowlarr? Then no other check looks at your sites.
const skipWith = {
  qbittorrent: ["DownloadClientCheck", "DownloadClientStatusCheck"],
  jellyfin: ["NotificationStatusCheck"],
  prowlarr: ["ApplicationStatusCheck", "ApplicationLongTermStatusCheck", "IndexerCheck", "IndexerRssCheck", "IndexerSearchCheck"],
};

// The list can be six hours old. So ask the app to look again first.
export async function freshList(app) {
  const api = app.type === "prowlarr" ? "/api/v1" : "/api/v3";
  const job = await ask(app, `${api}/command`, { method: "POST", send: { name: "CheckHealth" } });
  const isDone = await until(async () => (await ask(app, `${api}/command/${job.id}`)).status === "completed", 20);
  if (!isDone) throw new Problem(`${app.name} is still checking itself. Try again in a minute.`);
  return ask(app, `${api}/health`);
}

export const complaints = ["radarr", "sonarr", "prowlarr"].map((type) => ({
  id: `complaints-${type}`,
  needs: [type],
  name: (stack) => `${stack[type].name}'s own list`,

  async look(stack) {
    const app = stack[type];
    const seen = Object.keys(skipWith).filter((other) => stack[other]).flatMap((other) => skipWith[other]);
    const list = (await freshList(app)).filter((one) => ![...skip, ...seen].includes(one.source));
    if (!list.length) return null;
    const urgent = list.filter((one) => !canWait(one));
    const pile = urgent.length ? urgent : list; // what can wait never hides what can't
    const one = pile.find(wordsFor) ?? pile[0];
    const words = wordsFor(one) ?? ["APP reports a problem.", `It says: ${withoutKeys(one.message)}`];
    const [wrong, why, ...steps] = [...words, "You can read more in APP, under System > Status."].map((text) => text.replaceAll("APP", app.name).replace("SAYS", () => withoutKeys(one.message)));
    return { later: canWait(one), wrong, why, open: app, steps };
  },
}));
