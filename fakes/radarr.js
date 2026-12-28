// A pretend Radarr. It knows seven films and downloads nothing.
import { copiesOf, linesOf, swapIn } from "./copies.js";
import { find, posters, pretend } from "./pretend.js";
import { frontDoor, linkScreen, otherScreens } from "./settings.js";
import { filesOf, shelf } from "./shelf.js";
import { isShow, lookAgain, put, queueLine, searches } from "./world.js";

export function start({ port, world }) {
  const mine = () => world.list.filter((item) => !isShow(item));

  // The way Radarr describes a film. Films on your list have an id, others don't.
  const describe = (film) => ({
    tmdbId: film.number,
    title: film.title,
    year: film.year,
    runtime: film.minutes,
    images: posters(film),
    id: film.id,
    path: film.path ?? `${film.folder ?? world.setup.radarr.folders[0]}\\${film.title} (${film.year})`,
    rootFolderPath: film.folder ?? world.setup.radarr.folders[0],
    qualityProfileId: film.profile ?? 4,
    monitored: film.wanted,
    hasFile: film.stage === "here",
    inCinemas: film.undated ? undefined : `${film.year}-03-04T00:00:00Z`,
    isAvailable: !film.undated || film.from === "announced", // no date? Then it waits forever, unless you say otherwise
    added: film.asked,
    lastSearchTime: film.looked,
    movieFile: film.id && filesOf(film)[0],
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
        const found = find(world.films, params.get("term"));
        return [200, found.map((film) => describe(mine().find((one) => one.number === film.number) ?? film))];
      },
      ...linkScreen(world, "radarr", "/api/v3/downloadclient", ["QBittorrent"]),
      ...linkScreen(world, "radarr", "/api/v3/notification", ["MediaBrowser"]),
      ...otherScreens(world, "radarr"),
      ...shelf(world, "radarr"),
      ...copiesOf(world, "radarr"),
      "POST /api/v3/movie": async ({ body }) => {
        const isThere = () => mine().some((film) => film.number === body.tmdbId);
        if (isThere()) return [400, [{ errorMessage: "This movie has already been added" }]];
        const film = world.films.find((one) => one.number === body.tmdbId);
        // The real one looks up the film here. Did somebody else add it while it did that? Then its database says no.
        if (world.isSlow) await new Promise((done) => setTimeout(done, 300));
        if (isThere()) return [409, { message: "constraint failed\nUNIQUE constraint failed: MovieMetadata.TmdbId" }];
        return [201, describe(put(world, film, { wanted: body.monitored, folder: body.rootFolderPath, profile: body.qualityProfileId, from: body.minimumAvailability }))];
      },
      "GET /api/v3/movie": ({ params }) => {
        const number = params.get("tmdbId");
        return [200, mine().filter((film) => !number || film.number === Number(number)).map(describe)];
      },
      "PUT /api/v3/movie/editor": ({ body }) => {
        const films = mine().filter((film) => body.movieIds.includes(film.id));
        for (const film of films) Object.assign(film, { wanted: body.monitored, from: body.minimumAvailability ?? film.from });
        return [202, []];
      },
      "GET /api/v3/command": () => [200, [...searches(mine(), "MoviesSearch", (film) => ({ movieIds: [film.id] })), ...(world.isImporting ? [{ name: "ManualImport", status: "started" }] : [])]],
      "POST /api/v3/command": ({ body }) => {
        for (const film of mine()) if (body.movieIds?.includes(film.id)) lookAgain(film);
        world.putIn = body.files ?? world.putIn;
        for (const { movieId } of body.files ?? []) swapIn(mine().find((film) => film.id === movieId));
        return [201, { id: 1, name: body.name }];
      },
      "GET /api/v3/queue/details": () => [
        200,
        mine()
          .filter(() => !world.justStarted)
          .flatMap((film) => linesOf(film, queueLine)),
      ],
    },
  });
}
