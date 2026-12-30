// Radarr, Sonarr and Prowlarr keep a list of what bothers them. What's on it that we didn't check ourselves?
import { ask, Problem, withoutKeys } from "../apps.js";
import { until } from "../wait.js";

// Their own words are hard to read, so here are ours: what's wrong, why that matters, and the steps. The names on the left
// are what the app calls each problem. Only allDown is one of ours.
const known = {
  RemotePathMappingCheck: [
    "APP can't see the folder where qBittorrent puts its downloads.",
    "So finished downloads never get to your library.",
    "In qBittorrent, open Tools > Options > Downloads, and look at Default Save Path. If that folder is gone, make it again with the same name.",
    "If it's there and starts with C:\\Users, APP often can't open it. Make a folder like C:\\data\\downloads, and pick that one.",
    "If qBittorrent is in the VPN box, leave that path alone, and look at Remote Path Mappings in APP, under Settings > Download Clients.",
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
  DownloadClientCheck: ["APP can't download anything.", "Its download program is closed, or it doesn't have one.", "Look in APP, under Settings > Download Clients."],
  IndexerSearchCheck: ["APP has no sites to search.", "Without one, nothing you add can be found.", "Add one in Prowlarr, or in APP under Settings > Indexers. Which ones is up to you."],
  IndexerNoDefinitionCheck: [
    "APP dropped one of your search sites.",
    "The site may be gone or unsafe, so delete it. APP says: SAYS",
    "In APP, open Indexers and click that site. Then click Delete.",
    "In Radarr and Sonarr, open Settings > Indexers. If the site is still there, delete it too.",
  ],
  allDown: ["None of your search sites answer APP.", "It can't find anything right now. If your internet works, the sites are probably down. Check again tomorrow."],
  IndexerStatusCheck: ["Some search sites don't answer APP.", "The others still work. Check again tomorrow."],
  IndexerLongTermStatusCheck: ["Some search sites haven't answered APP for hours.", "The others still work, and this often passes.", "Look at them in Prowlarr, under Indexers."],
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
  name: (stack) => `${stack[type].name}'s own checks`,

  async look(stack) {
    const app = stack[type];
    const seen = Object.keys(skipWith).filter((other) => stack[other]).flatMap((other) => skipWith[other]);
    const list = (await freshList(app)).filter((one) => ![...skip, ...seen].includes(one.source));
    if (!list.length) return null;
    const urgent = list.filter((one) => !canWait(one));
    const pile = urgent.length ? urgent : list; // what can wait never hides what can't
    const one = pile.find(wordsFor) ?? pile[0];
    const words = wordsFor(one) ?? ["APP reports a problem.", "It says: SAYS", "In APP, open System > Status to read more."];
    const [wrong, why, ...steps] = words.map((text) => text.replaceAll("APP", app.name).replace("SAYS", () => withoutKeys(one.message)));
    return { later: canWait(one), wrong, why, open: steps.length ? app : undefined, steps }; // nothing to do in there? Then no button
  },
}));
