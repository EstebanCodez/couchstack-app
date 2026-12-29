// Radarr and Sonarr delete the folder too, a moment after they say yes. In OneDrive, Windows can refuse that, and then an empty one stays.
import { existsSync } from "node:fs";
import { chmod, readdir, rmdir } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { isOnThisPC } from "./apps.js";

export async function clearFolder(app, path, seconds = [10, 20, 60]) {
  if (!isOnThisPC(app)) return; // then the folder is on that other PC
  for (const some of seconds) {
    await wait(some * 1000, undefined, { ref: false });
    try {
      return await clear(path);
    } catch {
      if (!existsSync(path)) return; // it's gone already, as it should be
    }
  }
}

// A show has a folder for each season. So those go first, and then the one around them.
// rmdir only takes a folder with nothing in it. So a file that's still in there is safe, whatever goes wrong here.
async function clear(path) {
  for (const one of await readdir(path, { withFileTypes: true })) {
    if (one.isDirectory()) await clear(join(path, one.name));
  }
  await rmdir(path).catch(async (problem) => {
    if (!["EPERM", "EACCES"].includes(problem.code)) throw problem;
    await chmod(path, 0o777); // OneDrive can make it read-only, and then Windows says no
    await rmdir(path);
  });
}
