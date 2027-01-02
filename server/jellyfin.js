// Is it ready to watch, and where?
import { ask } from "./apps.js";

// Everything in Jellyfin, as a list you can look things up in: "movie 653" gives you its page.
// Jellyfin doesn't know the number of everything it has. So the name of the folder works too.
export async function findPages(jellyfin, host) {
  // Without collapseBoxSetItems=false, a collection takes the place of the movies in it.
  const found = await ask(jellyfin, "/Items?recursive=true&collapseBoxSetItems=false&includeItemTypes=Movie,Series&fields=ProviderIds,Path");
  const pages = new Map();
  for (const item of found.Items) {
    const link = linkTo(jellyfin, item.Id, host);
    const parts = item.Path?.split(slash) ?? [];
    if (item.Type === "Movie") {
      pages.set(`movie ${item.ProviderIds.Tmdb}`, link);
      pages.set(`movie ${parts.at(-2)}`, link); // a movie is a file, in a folder of its own
    } else {
      pages.set(`show ${item.ProviderIds.Tvdb}`, link);
      pages.set(`show ${parts.at(-1)}`, link); // a show is the folder
    }
  }
  return pages;
}

// Windows writes C:\movies\Nosferatu, and Linux writes /movies/Nosferatu. This gives you the last part of both.
const slash = /[\\/]/;
export const folderName = (path) => path.split(slash).at(-1);

// Jellyfin looks at your folders now and then. This tells it to do that now.
export async function lookNow(jellyfin) {
  await ask(jellyfin, "/Library/Refresh", { method: "POST" });
}
// Is it doing that already?
export async function isLooking(jellyfin) {
  const jobs = await ask(jellyfin, "/ScheduledTasks");
  return jobs.some(({ Key, State }) => Key === "RefreshLibrary" && State !== "Idle");
}

// On your phone, "localhost" means the phone. So use the name the phone called this PC by.
function linkTo(jellyfin, id, host) {
  const link = new URL(`${jellyfin.address}/web/#/details?id=${id}`);
  if (["localhost", "127.0.0.1"].includes(link.hostname)) link.hostname = host.split(":")[0];
  return link.href;
}
