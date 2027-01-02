// A pretend Prowlarr, qBittorrent and Jellyfin. Your page asks them very little, so they're small.
import { open, pretend } from "./pretend.js";
import { frontDoor, linkScreen } from "./settings.js";
import { seeds, torrentsOf } from "./shelf.js";
import { cardsOf, download, isShow } from "./world.js";

export function startProwlarr({ port, world }) {
  return pretend({
    port,
    name: "prowlarr",
    world,
    key: "pretend-key",
    answers: {
      ...frontDoor(world, "prowlarr", "/api/v1"),
      ...linkScreen(world, "prowlarr", "/api/v1/applications", ["Radarr", "Sonarr"]),
      "POST /api/v1/command": ({ body }) => {
        if (body.name === "ApplicationIndexerSync") {
          // Does an app say no to your sites? Then it gets none, and Prowlarr writes down why. The real one does that twice.
          for (const app of ["radarr", "sonarr"]) {
            const no = world.setup.prowlarr.refused?.[app];
            world.setup[app].sites = no ? [] : world.setup.prowlarr.sites;
            if (no) (world.setup.prowlarr.log ??= []).unshift(...[0, 1].map(() => ({ time: new Date().toISOString(), level: "warn", logger: app === "radarr" ? "RadarrV3Proxy" : "SonarrV3Proxy", message: no })));
          }
        }
        return [201, { id: 1, name: body.name }];
      },
      "GET /api/v1/log": () => [200, { records: world.setup.prowlarr.log ?? [] }],
    },
  });
}

export function startQbittorrent({ port, world }) {
  const mine = () => world.setup.qbittorrent;
  const cookie = "QBT_SID_28080=pretend-cookie"; // you get it for a name and a password, and it works like a key
  return pretend({
    port,
    name: "qbittorrent",
    world,
    key: ["Bearer pretend-key", cookie],
    answers: {
      "POST /api/v2/auth/login": open(({ body }) =>
        isYou(mine(), body.username, body.password) ? [204, undefined, { "Set-Cookie": `${cookie}; HttpOnly; path=/` }] : mine().isOld ? [200, "Fails."] : [401]),
      "POST /api/v2/app/rotateAPIKey": () => {
        if (mine().isOld) return [404]; // before 5.2 it had no keys
        mine().keys++; // in the real one, a new key kills the old one
        return [200, { apiKey: "pretend-key" }];
      },
      "GET /api/v2/app/version": () => [200, "v5.3.1"],
      "POST /api/v2/app/shutdown": () => {
        if (!world.staysOpen) world.moods.qbittorrent = "closed";
        return [200];
      },
      "GET /api/v2/app/buildInfo": () => [200, { libtorrent: "2.1.3.0" }],
      "GET /api/v2/app/preferences": () => [200, { ...world.network, current_interface_name: world.tiedName ?? "", web_ui_api_key: mine().keys ? "pretend-key" : "" }],
      "POST /api/v2/app/setPreferences": ({ body }) => {
        const { web_ui_username: name, web_ui_password: password, ...rest } = JSON.parse(body.json);
        if (name) mine().who = { name, password };
        if (rest.dht && world.trips) {
          world.trips = false; // it stops halfway, and only once
          return [500];
        }
        const old = { ...world.network };
        Object.assign(world.network, rest);
        const isNew = (key) => world.network[key] !== old[key];
        // Another card? Then it looks for that one. With the one it has already, it does nothing.
        if (isNew("current_network_interface")) world.tiedName = cardsOf(world).find((card) => card.value === world.network.current_network_interface)?.name ?? world.tiedName; // a card that isn't there: it keeps the old name
        // Another card or port is a new door, and then it forgets everybody it knew. Until its DHT goes off and on. No card, no door.
        if (isNew("current_network_interface") || (isNew("listen_port") && world.isDeaf !== true)) world.isDeaf = "alone";
        if (isNew("dht") && world.network.dht && world.isDeaf === "alone") world.isDeaf = false;
        return [200];
      },
      "GET /api/v2/sync/maindata": () => [200, { server_state: { free_space_on_disk: world.freeForDownloads ?? 900 * 1024 ** 3 } }],
      "GET /api/v2/transfer/info": () => [200, { connection_status: world.isDeaf === true ? "disconnected" : "connected", dl_info_speed: 0, dht_nodes: world.isDeaf ? 0 : 300 }],
      "POST /api/v2/torrents/reannounce": ({ body }) => {
        world.asked = body.hashes;
        return [200];
      },
      "GET /api/v2/app/networkInterfaceList": () => [200, cardsOf(world).map(({ name, value }) => ({ name, value }))],
      "GET /api/v2/app/networkInterfaceAddressList": ({ params }) => [
        200,
        cardsOf(world).find((card) => card.value === params.get("iface"))?.addresses ?? [],
      ],
      "GET /api/v2/torrents/info": ({ params }) => [
        200,
        [
          ...world.list.flatMap((item) => [item, item.other && { ...item, ...item.other }])
            .filter((item) => item?.stage === "downloading" && item.percent < 100).map((item) => download(world, item)),
          ...(params.get("filter") === "downloading" ? [] : [...finished(world), ...torrentsOf(world)]),
        ],
      ],
      ...seeds(world),
    },
  });
}

// It's all in, and Radarr or Sonarr didn't get to it yet. Then it's still in qBittorrent.
const finished = (world) => world.list.flatMap((item) => [item, item.other && { ...item, ...item.other }])
  .filter((item) => item?.stage === "moving" || (item?.stage === "downloading" && item.percent === 100))
  .map((item) => ({
    ...download(world, { percent: 100, ...item }),
    state: item.shared === undefined || item.goesOn ? "stalledUP" : "stoppedUP", // it stops after five minutes, or sooner when you do that yourself
    seeding_time: (item.shared ?? 0) * 60, // in seconds. shared is in minutes
    max_seeding_time: 5,
    ratio: 0.1,
    max_ratio: -1,
    content_path: item.place ?? "C:\\data\\downloads\\Copy",
  }));

// Jellyfin's first screens. Anybody can fill them in, once. As long as they're there, it tells everybody about itself too.
function firstScreens(world) {
  const mine = () => world.setup.jellyfin;
  const isNew = () => Boolean(mine().isNew);
  const info = () => [200, { ProductName: "Jellyfin Server", StartupWizardCompleted: !isNew() }];
  return {
    "GET /System/Info/Public": open(info),
    "GET /System/Info": open(info, isNew),
    "POST /Startup/Configuration": open(() => [204], isNew),
    "GET /Startup/User": open(() => {
      mine().who ??= { name: "root", password: "" }; // asking for it is what makes it
      return [200, { Name: mine().who.name }];
    }, isNew),
    "POST /Startup/User": open(({ body }) => {
      if (!mine().who) return [404];
      if (mine().who.password) return [403];
      mine().who = { name: body.Name, password: body.Password };
      return [204];
    }, isNew),
    "POST /Startup/RemoteAccess": open(() => [204], isNew),
    "POST /Startup/Complete": open(() => {
      mine().isNew = false;
      return [204];
    }, isNew),
  };
}

export function startJellyfin({ port, world }) {
  const mine = () => world.setup.jellyfin;
  const token = (word) => `MediaBrowser Token="${word}"`;
  const key = [token("pretend-key")]; // signing in adds a pass to this list, and signing out takes it off again
  return pretend({
    port,
    name: "jellyfin",
    world,
    key,
    answers: {
      ...firstScreens(world),
      "POST /Users/AuthenticateByName": open(({ body: { Username, Pw } }) => {
        if (!Username) return [400];
        if (Username !== "kid" && !isYou(mine(), Username, Pw)) return [401];
        const pass = Username === "kid" ? "kids-pass" : "pretend-pass"; // kid is an account that may only watch
        key.push(token(pass));
        if (world.moods.jellyfin === "newkey") delete world.moods.jellyfin; // you're in, so you can get at the new key
        return [200, { AccessToken: pass }];
      }),
      "GET /Sessions": () => [200, world.isWatching ? [{}, { NowPlayingItem: { Name: "Nosferatu" } }] : [{}]],
      "POST /Sessions/Logout": ({ headers }) => {
        key.splice(key.indexOf(headers.authorization), 1);
        return [204];
      },
      "GET /Auth/Keys": ({ headers }) => {
        if (headers.authorization === token("kids-pass")) return [403];
        return [200, { Items: mine().keys.map((name) => ({ AppName: name, AccessToken: "pretend-key" })) }];
      },
      "POST /Auth/Keys": ({ params }) => {
        mine().keys.push(params.get("app"));
        return [204];
      },
      "GET /ScheduledTasks": () => [200, [{ Key: "RefreshGuide", State: "Idle" }, { Key: "RefreshLibrary", State: mine().isLooking ? "Running" : "Idle" }]],
      "POST /Library/Refresh": () => {
        for (const item of world.list) item.unseen = false;
        mine().skipped = [];
        world.refreshed = true;
        return [204];
      },
      // One library has one folder in here. In a test it can have more: then it's a list in the list.
      "GET /Library/VirtualFolders": () => [200, mine().folders.map((folder, i) => ({ Name: `Library ${i}`, Locations: [folder].flat() }))],
      "POST /Library/VirtualFolders": ({ params }) => {
        if (!world.onDisk.includes(params.get("paths"))) return [400];
        mine().folders.push(params.get("paths")); // also when it's there already. Then you have it twice
        return [204];
      },
      "POST /Library/VirtualFolders/Paths": ({ body: { Name, PathInfo } }) => {
        if (!world.onDisk.includes(PathInfo.Path)) return [404];
        const i = Number(Name.split(" ")[1]);
        mine().folders[i] = [mine().folders[i], PathInfo.Path].flat(); // also when it's there already
        return [204];
      },
      "GET /Library/PhysicalPaths": () => {
        const { skipped } = mine();
        const folders = mine().folders.flat();
        // A folder inside another one never gets on this list, however often Jellyfin looks.
        const isInside = (folder) => folders.some((other) => folder.startsWith(`${other}\\`));
        return [200, folders.filter((folder) => !skipped.includes(folder) && !isInside(folder))];
      },
      "GET /Items": ({ params }) => {
        const ready = world.list.filter((item) => item.stage === "here" && !item.unseen);
        const Items = ready.map((item) => {
          // The real one puts a collection in the place of the movies in it, unless you ask it not to.
          if (item.inCollection && params.get("collapseBoxSetItems") !== "false") return { Id: "a-collection", Type: "BoxSet", ProviderIds: {} };
          return {
            Id: `page-of-${item.number}`,
            Type: isShow(item) ? "Series" : "Movie",
            ProviderIds: item.noNumber ? {} : isShow(item) ? { Tvdb: String(item.number) } : { Tmdb: String(item.number) },
            // A show is a folder. A movie is a file in one.
            Path: isShow(item) ? `/media/tv/${item.title}` : `/media/movies/${item.title} (${item.year})/the-movie.mkv`,
          };
        });
        return [200, { Items }];
      },
    },
  });
}

const isYou = ({ who }, name, password) => name === who?.name && password === who.password;
