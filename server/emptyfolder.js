// Radarr and Sonarr delete the folder too, a moment after they say yes. In OneDrive, Windows can refuse that, and then an empty one stays.
import { chmod, rmdir } from "node:fs/promises";
import { setTimeout as wait } from "node:timers/promises";
import { isOnThisPC } from "./apps.js";

// rmdir only takes a folder with nothing in it. So a file that's still in there is safe, whatever goes wrong here.
export async function clearFolder(app, path, seconds = [10, 20, 60]) {
  if (!isOnThisPC(app)) return; // then the folder is on that other PC
  for (const some of seconds) {
    await wait(some * 1000, undefined, { ref: false });
    try {
      return await rmdir(path);
    } catch ({ code }) {
      if (code === "ENOENT") return; // it's gone already, as it should be
      if (code === "EPERM" || code === "EACCES") await chmod(path, 0o777).catch(() => {}); // read-only? Not anymore
    }
  }
}
