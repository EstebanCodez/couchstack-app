// A pretend Sonarr. Like the pretend Radarr, with seasons and episodes.
import { copiesOf, episodeId, linesOf, swapIn } from "./copies.js";
import { find, posters, pretend } from "./pretend.js";
import { frontDoor, linkScreen, otherScreens } from "./settings.js";
import { filesOf, shelf } from "./shelf.js";
import { isShow, lookAgain, put, queueLine, searches, soon } from "./world.js";

// It gets its newest version. For that it stops, and then it starts again.
function update(world) {
  world.moods.sonarr = "closed";
  soon(world, () => {
    world.setup.sonarr.isOld = false;
    delete world.moods.sonarr;
  });
}

const longAgo = "1960-01-05T00:00:00Z";

export function start({ port, world }) {
  const mine = () => world.list.filter(isShow);
  const add = (numbers) => numbers.reduce((sum, number) => sum + number, 0);

  // The way Sonarr describes a show.
  const describe = (show) => {
    const picked = show.seasons ?? [];
    let left = show.stage === "here" ? Infinity : show.have; // files to hand out over the seasons you picked
    const seasons = show.episodes.map((total, i) => {
      const isPicked = picked.includes(i + 1);
      const isKept = show.kept?.includes(i + 1); // you switched it off again, and its files are still here
      const loose = i === 0 && !isPicked ? show.loose ?? 0 : 0; // a few episodes switched on, in a season that's off
      const out = Math.min(show.dated ?? total, total - (show.fewer ?? 0)); // some have no date, aren't out yet, or you switched them off
      const files = isKept ? total : isPicked ? Math.min(left, out) : 0;
      const isUndated = show.undated?.includes(i + 1); // nobody wrote down when it came out. Then it only counts what's here
      const isWanted = isPicked && !show.thrownAway?.includes(i + 1); // a season can be on, with every episode in it off
      if (isPicked) left -= files;
      return {
        seasonNumber: i + 1,
        monitored: isPicked,
        // It only knows once the show is on your list. And a season without episodes has no numbers at all.
        statistics: total && !show.isBrandNew ? {
          totalEpisodeCount: show.id ? total : 0,
          episodeCount: isKept ? total : isWanted ? (isUndated ? files : out) : loose,
          episodeFileCount: files,
          previousAiring: isWanted && !isUndated ? longAgo : undefined, // the last one, of those that are on
          nextAiring: isPicked ? show.next : undefined, // only when there's one to come, and it's switched on
        } : undefined,
      };
    });
    const all = (what) => add(seasons.map((season) => season.statistics?.[what] ?? 0));
    return {
      tvdbId: show.number,
      title: show.title,
      year: show.year,
      runtime: show.minutes,
      seriesType: show.type ?? "standard", // "daily" for a show with a new one every day
      images: posters(show),
      id: show.id,
      path: `${show.folder ?? world.setup.sonarr.folders[0]}\\${show.title}`,
      rootFolderPath: show.folder ?? world.setup.sonarr.folders[0],
      qualityProfileId: show.profile ?? 4,
      monitored: show.wanted,
      added: show.asked,
      addOptions: show.addOptions,
      ended: !show.episodes.includes(0), // no new episodes, ever
      seasons,
      statistics: show.isBrandNew ? undefined : { // for less than a second it has no numbers
        totalEpisodeCount: all("totalEpisodeCount"),
        episodeCount: all("episodeCount"),
        episodeFileCount: all("episodeFileCount"),
        sizeOnDisk: show.id ? filesOf(show).reduce((sum, file) => sum + file.size, 0) : 0,
      },
    };
  };

  return pretend({
    port,
    name: "sonarr",
    world,
    key: "pretend-key",
    answers: {
      ...frontDoor(world, "sonarr"),
      "GET /api/v3/series/lookup": ({ params }) => {
        if (!params.get("term")) return [503, { message: "Search for '' failed." }];
        const found = find(world.shows, params.get("term"));
        return [200, found.map((show) => describe(mine().find((one) => one.number === show.number) ?? show))];
      },
      ...linkScreen(world, "sonarr", "/api/v3/downloadclient", ["QBittorrent"]),
      ...linkScreen(world, "sonarr", "/api/v3/notification", ["MediaBrowser"]),
      ...otherScreens(world, "sonarr"),
      ...shelf(world, "sonarr"),
      ...copiesOf(world, "sonarr"),
      "POST /api/v3/series": ({ body }) => {
        const show = world.shows.find((one) => one.number === body.tvdbId);
        // The real one switches every season on, unless you say "none".
        const seasons = body.addOptions?.monitor === "none" ? [] : show.episodes.map((_, i) => i + 1);
        const made = put(world, show, {
          wanted: body.monitored,
          folder: body.rootFolderPath,
          profile: body.qualityProfileId,
          type: body.seriesType, // leave it out, and the real one makes it a standard show
          seasons,
          nextOnes: body.monitorNewItems ?? "all", // what it does with a season that comes out next year
        });
        if (world.isSlow) {
          // The real one knows the episodes first. Then it does what addOptions says, and throws that away.
          Object.assign(made, { seasons: [1, 2, 3], addOptions: body.addOptions });
          setTimeout(() => Object.assign(made, { seasons, addOptions: undefined }), 300);
        }
        return [201, describe(made)];
      },
      "GET /api/v3/series": ({ params }) => {
        const number = params.get("tvdbId");
        return [200, mine().filter((show) => !number || show.number === Number(number)).map(describe)];
      },
      "GET /api/v3/series/:id": ({ id }) => [200, describe(mine().find((show) => show.id === id))],
      "PUT /api/v3/series/:id": ({ id, body }) => {
        const show = mine().find((one) => one.id === id);
        show.wanted = body.monitored;
        const before = describe(show).statistics.episodeCount;
        show.thrownAway = show.thrownAway?.filter((one) => show.seasons.includes(one)); // a season that goes on takes its episodes along
        show.seasons = body.seasons.filter((season) => season.monitored).map((season) => season.seasonNumber);
        const isMore = describe(show).statistics.episodeCount > before;
        if (isMore && show.stage === "here") Object.assign(show, { stage: "looking", percent: 0, have: before });
        return [202, describe(show)];
      },
      "PUT /api/v3/series/editor": ({ body }) => {
        for (const show of mine()) if (body.seriesIds.includes(show.id)) show.wanted = body.monitored;
        return [202, []];
      },
      // One by one: is it on, is it here, and when did it come out? For some old seasons nobody wrote that down.
      "GET /api/v3/episode": ({ params }) => {
        const show = mine().find((one) => one.id === Number(params.get("seriesId")));
        return [200, describe(show).seasons.flatMap(({ seasonNumber, monitored, statistics: all }) =>
          Array.from({ length: all?.totalEpisodeCount ?? 0 }, (_, i) => ({
            id: episodeId(show, seasonNumber, i),
            seriesId: show.id,
            seasonNumber,
            monitored: monitored && !show.thrownAway?.includes(seasonNumber),
            hasFile: i < all.episodeFileCount,
            airDateUtc: show.undated?.includes(seasonNumber) || i >= (show.dated ?? Infinity) ? undefined : longAgo,
            lastSearchTime: show.looked,
          })))];
      },
      // Episodes on, one by one.
      "PUT /api/v3/episode/monitor": ({ body }) => {
        for (const id of body.episodeIds) {
          const show = mine().find((one) => one.id === Math.floor(id / 10_000));
          show.thrownAway = show.thrownAway.filter((season) => season !== Math.floor(id / 100) % 100);
        }
        return [202, []];
      },
      "GET /api/v3/command": () => [200, [...searches(mine(), "SeasonSearch", (show) => ({ seriesId: show.id })), ...(world.isImporting ? [{ name: "ManualImport", status: "started" }] : [])]],
      "POST /api/v3/command": ({ body }) => {
        if (body.name === "RefreshMonitoredDownloads") world.askedSonarr = true; // it asks qBittorrent what's there, right now
        const show = mine().find((one) => one.id === body.seriesId);
        if (show) lookAgain(show);
        if (show) (world.jobs ??= []).push(body.name === "SeasonSearch" ? body.seasonNumber : body.name);
        for (const { seriesId } of body.files ?? []) swapIn(mine().find((one) => one.id === seriesId));
        if (body.name === "ApplicationUpdate") update(world);
        if (body.name === "DownloadedEpisodesScan") world.scanned = body;
        return [201, { id: 1, name: body.name }];
      },
      "GET /api/v3/queue/details": () => [
        200,
        mine()
          .filter(() => !world.justStarted)
          .flatMap((show) => linesOf(show, queueLine)),
      ],
      // Its diary starts with the oldest. For a show that came in more than once, came is a list.
      "GET /api/v3/history/since": ({ params }) => [
        200,
        mine()
          .filter((show) => show.stage === "here")
          .flatMap((show) => [show.came ?? show.asked].flat().map((date) => ({ seriesId: show.id, date })))
          .filter((one) => new Date(one.date) > new Date(params.get("date")))
          .sort((a, b) => new Date(a.date) - new Date(b.date)),
      ],
      "GET /api/v3/wanted/missing": () => [
        200,
        { records: mine().filter((show) => show.stage !== "here" && !show.undated).map((show) => ({ seriesId: show.id, lastSearchTime: show.looked })) },
      ],
    },
  });
}
