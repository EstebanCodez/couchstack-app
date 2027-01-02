// A pretend Radarr. It knows ten movies and downloads nothing.
import { copiesOf, linesOf, swapIn } from "./copies.js";
import { find, posters, pretend } from "./pretend.js";
import { frontDoor, linkScreen, otherScreens } from "./settings.js";
import { filesOf, shelf } from "./shelf.js";
import { isShow, lookAgain, put, queueLine, searches } from "./world.js";

export function start({ port, world }) {
  const mine = () => world.list.filter((item) => !isShow(item));

  // The way Radarr describes a movie. Movies on your list have an id, others don't.
  const describe = (movie) => ({
    tmdbId: movie.number,
    title: movie.title,
    year: movie.year,
    runtime: movie.minutes,
    images: posters(movie),
    id: movie.id,
    path: movie.path ?? `${movie.folder ?? world.setup.radarr.folders[0]}\\${movie.title} (${movie.year})`,
    rootFolderPath: movie.folder ?? world.setup.radarr.folders[0],
    qualityProfileId: movie.profile ?? 4,
    monitored: movie.wanted,
    hasFile: movie.stage === "here",
    inCinemas: movie.undated ? undefined : `${movie.year}-03-04T00:00:00Z`,
    isAvailable: !movie.undated || movie.from === "announced", // no date? Then it waits forever, unless you say otherwise
    added: movie.asked,
    lastSearchTime: movie.looked,
    movieFile: movie.id && filesOf(movie)[0],
  });

  return pretend({
    port,
    name: "radarr",
    world,
    key: "pretend-key",
    answers: {
      ...frontDoor(world, "radarr"),
      "GET /api/v3/movie/lookup": ({ params }) => {
        if (!params.get("term")) return [503, { message: "Search for '' failed." }];
        const found = find(world.movies, params.get("term"));
        return [200, found.map((movie) => describe(mine().find((one) => one.number === movie.number) ?? movie))];
      },
      ...linkScreen(world, "radarr", "/api/v3/downloadclient", ["QBittorrent"]),
      ...linkScreen(world, "radarr", "/api/v3/notification", ["MediaBrowser"]),
      ...otherScreens(world, "radarr"),
      ...shelf(world, "radarr"),
      ...copiesOf(world, "radarr"),
      "POST /api/v3/movie": async ({ body }) => {
        const isThere = () => mine().some((movie) => movie.number === body.tmdbId);
        if (isThere()) return [400, [{ errorMessage: "This movie has already been added" }]];
        const movie = world.movies.find((one) => one.number === body.tmdbId);
        // The real one looks up the movie here. Did somebody else add it while it did that? Then its database says no.
        if (world.isSlow) await new Promise((done) => setTimeout(done, 300));
        if (isThere()) return [409, { message: "constraint failed\nUNIQUE constraint failed: MovieMetadata.TmdbId" }];
        return [201, describe(put(world, movie, { wanted: body.monitored, folder: body.rootFolderPath, profile: body.qualityProfileId, from: body.minimumAvailability }))];
      },
      "GET /api/v3/movie": ({ params }) => {
        const number = params.get("tmdbId");
        return [200, mine().filter((movie) => !number || movie.number === Number(number)).map(describe)];
      },
      "PUT /api/v3/movie/editor": ({ body }) => {
        const movies = mine().filter((movie) => body.movieIds.includes(movie.id));
        for (const movie of movies) Object.assign(movie, { wanted: body.monitored, from: body.minimumAvailability ?? movie.from });
        return [202, []];
      },
      "GET /api/v3/command": () => [200, [...searches(mine(), "MoviesSearch", (movie) => ({ movieIds: [movie.id] })), ...(world.isImporting ? [{ name: "ManualImport", status: "started" }] : [])]],
      "POST /api/v3/command": ({ body }) => {
        if (body.name === "RefreshMonitoredDownloads") world.askedRadarr = true; // it asks qBittorrent what's there, right now
        for (const movie of mine()) if (body.movieIds?.includes(movie.id)) lookAgain(movie);
        world.putIn = body.files ?? world.putIn;
        for (const { movieId } of body.files ?? []) swapIn(mine().find((movie) => movie.id === movieId));
        return [201, { id: 1, name: body.name }];
      },
      "GET /api/v3/queue/details": () => [
        200,
        mine()
          .filter(() => !world.justStarted)
          .flatMap((movie) => linesOf(movie, queueLine)),
      ],
    },
  });
}
