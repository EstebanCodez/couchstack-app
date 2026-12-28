// A folder outside OneDrive, for the movies and shows you add from now on. What's there already stays where it is.
import { ask, Problem } from "../apps.js";

// On the drive where you have a folder already. Do you have them on two drives? Then the one with the most room.
export function newHome(app, all) {
  const [most] = all.toSorted((a, b) => b.freeSpace - a.freeSpace);
  return `${most.path[0]}:\\data\\media\\${app.type === "radarr" ? "movies" : "tv"}`;
}

// Jellyfin goes first. If that fails, new movies still go where it looks.
export async function useNewHome({ pc, jellyfin }, app, all) {
  const home = newHome(app, all);
  await pc.makeFolder(home).catch((error) => {
    console.error(error);
    throw new Problem(`Windows doesn't let me make ${home}. Is that drive full? Make some room, then try again.`);
  });
  await showJellyfin(jellyfin, app, all.map((folder) => folder.path), home);
  await ask(app, "/api/v3/rootfolder", { method: "POST", send: { path: home } });
}

// It goes in the library that has the old folder. If you add a folder twice, Jellyfin has it twice. So look first.
async function showJellyfin(jellyfin, app, old, home) {
  const libraries = await ask(jellyfin, "/Library/VirtualFolders");
  const tidy = (folder) => `${folder.replace(/[\\/]+$/, "")}\\`.toLowerCase(); // Windows doesn't care about capitals
  const having = (folder) => libraries.find((one) => one.Locations.some((place) => tidy(folder).startsWith(tidy(place))));
  if (having(home)) return;
  const library = old.map(having).find(Boolean);
  if (!library) throw new Problem(`Jellyfin doesn't look in ${old[0]}, so I can't tell which library to use. In Jellyfin, open Dashboard > Libraries. Click the three dots on the one with your ${app.type === "radarr" ? "movies" : "shows"}, then Manage library. Click the plus next to Folders, add ${home}, and click OK. Then press this button again.`);
  await ask(jellyfin, "/Library/VirtualFolders/Paths?refreshLibrary=true", { method: "POST", send: { Name: library.Name, PathInfo: { Path: home } } });
}
