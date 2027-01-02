// It's downloaded. But Radarr and Sonarr only ask qBittorrent once a minute if something is done, and Jellyfin waits a minute too
// before it looks at a new file. So your page tells them to look right away.
import { ask } from "./apps.js";
import { isLooking, lookNow } from "./jellyfin.js";
import { bringBack } from "./library.js";

const pause = 15_000; // your page tells us every five seconds, and your phone can do that too

export function makeHurry(stack) {
  const told = new Map(); // when we told each of them
  let looks = 0; // and when Jellyfin started to look
  return async ({ kind, isIn, came }) => { // came: when the newest file got here
    const app = isIn ? stack.jellyfin : kind === "show" ? stack.sonarr : stack.radarr;
    if (!app || Date.now() - (told.get(app.type) ?? 0) < pause) return {};
    if (isIn && new Date(came).getTime() + pause < looks) return {}; // it started after that, so it finds this one too
    told.set(app.type, Date.now());
    if (!isIn) {
      await ask(app, "/api/v3/command", { method: "POST", send: { name: "RefreshMonitoredDownloads" } });
      if (kind === "show" && stack.qbittorrent) await bringBack(stack);
    } else if (!(await isLooking(app))) { // it would stop, and start all over
      await lookNow(app);
      looks = Date.now();
    }
    return {};
  };
}
