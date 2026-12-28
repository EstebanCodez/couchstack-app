// "Done" means nothing until you've seen it work. This tests every link, then sends a movie all the way through.
import { existsSync } from "node:fs";
import path from "node:path";
import { Problem, ask } from "../server/apps.js";
import { links, whatsWrong } from "../server/links.js";
import { pickFolder, pickProfile } from "../server/radarr.js";
import { until } from "../server/wait.js";

export async function testAllLinks(stack) {
  for (const link of links) {
    const wrong = await whatsWrong(stack, link);
    if (wrong) throw new Problem(`${stack[link.from].name} to ${stack[link.to].name}: ${wrong}`);
  }
  return `all ${links.length} work`;
}

const movie = { number: 10378, name: "Big Buck Bunny (2008)" };

export async function sendMovie({ radarr, jellyfin }, folder) {
  const waiting = path.join(folder, "data", "downloads", movie.name);
  if (!existsSync(waiting)) throw new Problem(`Put the movie in ${waiting} first.`);

  let [mine] = await ask(radarr, `/api/v3/movie?tmdbId=${movie.number}`);
  // A copy from an earlier round would pass this test without our help. Then we've proven nothing.
  if (!mine && existsSync(path.join(folder, "data", "media", "movies", movie.name))) {
    throw new Problem(`There's an old ${movie.name} in your movies folder. Delete it, or this proves nothing.`);
  }
  mine ??= await addQuietly(radarr);

  // "A download is finished, come and get it." Copy leaves the first one there for next time.
  if (!mine.hasFile) {
    await ask(radarr, "/api/v3/command", {
      method: "POST",
      send: { name: "DownloadedMoviesScan", path: `/data/downloads/${movie.name}`, importMode: "Copy" },
    });
    const here = await until(async () => (await ask(radarr, `/api/v3/movie/${mine.id}`)).hasFile, 60);
    if (!here) throw new Problem("Radarr didn't bring the movie over. Look in Radarr under Activity > Queue.");
  }

  // Jellyfin waits a minute on purpose before it looks.
  const seen = await until(async () => {
    const { Items } = await ask(jellyfin, "/Items?recursive=true&includeItemTypes=Movie&fields=Path");
    return Items.some((one) => one.Path.includes(movie.name));
  }, 150);
  if (!seen) throw new Problem("Radarr has the movie, but it never got to Jellyfin.");
  return `it's in Jellyfin. Press play at ${jellyfin.address}`;
}

async function addQuietly(radarr) {
  const [folder, profile] = await Promise.all([pickFolder(radarr), pickProfile(radarr)]);
  return ask(radarr, "/api/v3/movie", {
    method: "POST",
    send: { tmdbId: movie.number, qualityProfileId: profile.id, rootFolderPath: folder.path, monitored: false },
  });
}
