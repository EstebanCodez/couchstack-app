// The settings screens of a pretend Radarr, Sonarr and Prowlarr. They remember what you change, like the real ones.
import { open } from "./pretend.js";

// Blank forms for links. They arrive filled in wrong, and that's how the real ones do it too.
const forms = {
  QBittorrent: {
    ticks: ["enable"],
    boxes: { host: "localhost", port: 8080, useSsl: false, urlBase: "", apiKey: "", username: "", password: "", category: "movies" },
    to: "qbittorrent",
  },
  MediaBrowser: {
    ticks: ["onDownload", "onUpgrade"],
    boxes: { host: "", port: 8096, useSsl: false, urlBase: "", apiKey: "", notify: false, updateLibrary: true },
    to: "jellyfin",
  },
  Radarr: { ticks: [], boxes: { prowlarrUrl: "http://localhost:9696", baseUrl: "http://localhost:7878", apiKey: "" }, to: "radarr" },
  Sonarr: { ticks: [], boxes: { prowlarrUrl: "http://localhost:9696", baseUrl: "http://localhost:8989", apiKey: "" }, to: "sonarr" },
};

const blank = (kind) => ({
  implementation: kind,
  fields: Object.entries(forms[kind].boxes).map(([name, value]) => ({ name, value })),
  ...Object.fromEntries(forms[kind].ticks.map((tick) => [tick, false])),
});

// A Sonarr from a year ago has no box for qBittorrent's key.
const withoutKey = (form) => ({ ...form, fields: form.fields.filter((box) => box.name !== "apiKey") });

// What's wrong with a filled-in form? Nothing means the link works.
function judge(world, form) {
  const boxes = Object.fromEntries(form.fields.map((box) => [box.name, box.value]));
  if (boxes.apiKey && boxes.username) return [{ errorMessage: "Username must be empty when using API Key." }]; // it's one or the other
  const { to } = forms[form.implementation];
  const address = boxes.baseUrl ?? `http${boxes.useSsl ? "s" : ""}://${boxes.host}:${boxes.port}${boxes.urlBase}`;
  if (address !== world.addresses[to] || world.moods[to] === "closed") {
    return [{ propertyName: "Host", errorMessage: `Unable to connect to ${to}`, detailedDescription: `Connection refused (${address.slice(7)})` }];
  }
  const isIn = boxes.apiKey === "pretend-key" || (boxes.username && boxes.password === "pretend-password");
  if (!isIn) return [{ propertyName: "Username", errorMessage: "Authentication Failure" }];
  if (boxes.notify) return [{ propertyName: "Notify", errorMessage: "Unable to send notification to Emby" }]; // Jellyfin can't do that
  // It got in. These are about something else. In German, because you can pick a language in Radarr. So nobody can look at the words.
  if (boxes.category === "") return [{ propertyName: "MovieCategory", errorMessage: "Kategorie wird empfohlen", isWarning: true }];
  if (to === "qbittorrent" && world.network.max_ratio_act === 1) {
    return [{ propertyName: "", errorMessage: "qBittorrent ist so konfiguriert, dass Torrents entfernt werden", detailedDescription: "..." }];
  }
  if (boxes.recentMoviePriority === 1) return [{ propertyName: "RecentMoviePriority", errorMessage: "Warteschlangen nicht aktiviert" }];
  return [];
}

// The six links between them, the way they'd be on a PC where everything works.
const usual = {
  radarr: ["QBittorrent", "MediaBrowser"],
  sonarr: ["QBittorrent", "MediaBrowser"],
  prowlarr: ["Radarr", "Sonarr"],
};

export function connectAll(world) {
  for (const [app, kinds] of Object.entries(usual)) {
    world.setup[app].links = kinds.map((kind, i) => {
      const link = { ...blank(kind), id: i + 1 };
      const baseUrl = world.addresses[forms[kind].to];
      const { hostname: host, port } = new URL(baseUrl);
      const right = { host, port: Number(port), useSsl: false, urlBase: "", apiKey: "pretend-key", prowlarrUrl: world.addresses.prowlarr, baseUrl };
      for (const box of link.fields) if (box.name in right) box.value = right[box.name];
      for (const tick of forms[kind].ticks) link[tick] = true;
      return link;
    });
  }
}

// One screen with links on it, like Radarr's download clients. kinds says which forms it has.
export function linkScreen(world, app, path, kinds) {
  const all = () => world.setup[app].links;
  const isExtra = ({ protocol }) => protocol && path.endsWith("/downloadclient"); // another program than qBittorrent, like Transmission
  const here = () => all().filter((link) => kinds.includes(link.implementation) || isExtra(link));
  return {
    [`GET ${path}`]: () => [200, here()],
    [`GET ${path}/schema`]: () => [200, kinds.map(blank).map((form) => (world.setup[app].isOld ? withoutKey(form) : form))],
    [`POST ${path}/test`]: ({ body }) => {
      const problems = judge(world, body);
      return problems.length ? [400, problems] : [200, {}];
    },
    [`POST ${path}`]: ({ body }) => {
      const isTaken = here().some((one) => one.name && one.name.toLowerCase() === body.name?.toLowerCase()); // "Radarr" and "radarr" are the same
      if (isTaken) return [400, [{ errorMessage: "Should be unique" }]];
      const problems = body.enable === false ? [] : judge(world, body); // one that's off isn't tested
      if (problems.length) return [400, problems];
      const link = { ...body, id: all().length + 1 };
      all().push(link);
      return [201, link];
    },
    [`PUT ${path}/:id`]: ({ id, body, params }) => {
      const problems = params.get("forceSave") ? [] : judge(world, body);
      if (problems.length) return [400, problems];
      world.setup[app].links = all().map((old) => (old.id === id ? body : old));
      return [202, body];
    },
  };
}

const newest = "9.9.9";

// What Radarr, Sonarr and Prowlarr all have: a front door, a name, and a list of what bothers them.
export function frontDoor(world, app, api = "/api/v3") {
  const mine = () => world.setup[app];
  return {
    "GET /ping": open(() => [200, { status: "OK" }]),
    // Without a login, this hands the key to anybody. With one, it sends you to the login page.
    "GET /initialize.json": open(() => (mine().login ? [302, undefined, { Location: "/login" }] : [200, { apiKey: "oops" }])),
    "GET /login": open(() => [200, "a login page"]),
    // Settings > General. Is there a login, and does it let some people in without it? Then loginFor says who.
    [`GET ${api}/config/host`]: () => {
      const { login, loginFor, who, host } = mine();
      const authenticationMethod = login || loginFor ? "forms" : "none";
      return [200, { ...host, authenticationMethod, authenticationRequired: loginFor ?? "enabled", username: who?.name ?? "" }];
    },
    [`PUT ${api}/config/host`]: ({ body: { username, password, passwordConfirmation, ...host } }) => {
      if (password !== passwordConfirmation) return [400, [{ errorMessage: "Must match Password" }]];
      const login = host.authenticationMethod === "forms" && host.authenticationRequired === "enabled";
      Object.assign(mine(), { login, host, who: { name: username.toLowerCase(), password } }); // small letters, like the real ones
      return [202, {}];
    },
    [`GET ${api}/system/status`]: () => [200, { appName: app[0].toUpperCase() + app.slice(1), version: mine().isOld ? "1.0.0" : newest, startTime: world.justStarted ?? "2026-01-01T00:00:00Z" }],
    // The versions there are. Can it get the first one itself? Then that one is installable.
    [`GET ${api}/update`]: () =>
      world.noUpdates ? [500, { message: "No such host is known" }] : [200, [{ version: newest, installable: Boolean(mine().isOld) }]],
    [`GET ${api}/health`]: () => {
      const closed = app !== "prowlarr" && world.moods.qbittorrent === "closed";
      return [200, [...(closed ? [{ source: "DownloadClientCheck" }] : []), ...mine().complaints]];
    },
    [`POST ${api}/command`]: ({ body }) => [201, { id: 1, name: body.name }],
    [`GET ${api}/command/:id`]: () => [200, { status: mine().isBusy ? "started" : "completed" }],
    [`GET ${api}/indexer`]: () => [200, mine().sites],
  };
}

// The rest of the settings in Radarr and Sonarr that we look at.
export function otherScreens(world, app) {
  const mine = () => world.setup[app];
  return {
    "GET /api/v3/remotepathmapping": () => [200, world.otherNames],
    "GET /api/v3/rootfolder": () => [
      200,
      mine().folders.map((path, i) => ({
        id: i + 1,
        path,
        accessible: path !== world.gone,
        freeSpace: world.freeIn[path] ?? world.freeSpace,
      })),
    ],
    "POST /api/v3/rootfolder": ({ body: { path } }) => {
      const is = (wrong) => [400, [{ errorMessage: `Path '${path}' ${wrong}` }]];
      if (!world.onDisk.includes(path)) return is("does not exist");
      if (mine().folders.includes(path)) return is("is already configured as a root folder");
      mine().folders.push(path);
      return [201, { path }];
    },
    "DELETE /api/v3/rootfolder/:id": ({ id }) => {
      mine().folders.splice(id - 1, 1);
      return [200, {}];
    },
    // Sonarr 5 doesn't show the limits in this list anymore. They're in its profiles.
    "GET /api/v3/qualitydefinition": () => [200, mine().isFive ? mine().sizes.map(({ id, quality }) => ({ id, quality })) : mine().sizes],
    "PUT /api/v3/qualitydefinition/update": ({ body }) => {
      mine().sizes = mine().sizes.map((old) => body.find((one) => one.id === old.id) ?? old);
      return [202, mine().sizes];
    },
    "GET /api/v3/qualityprofile": () => [
      200,
      mine().isFive ? [{ id: 4, name: "HD-1080p", items: [{ name: "All of them", items: mine().sizes, allowed: true }] }] : mine().profiles,
    ],
    "PUT /api/v3/qualityprofile/:id": ({ id, body }) => {
      const isOn = body.items.some((one) => one.allowed && (one.quality?.id ?? one.id) === body.cutoff);
      if (body.cutoff && !isOn) return [400, [{ errorMessage: "Cutoff must be an allowed quality or group" }]];
      mine().profiles = mine().profiles.map((old) => (old.id === id ? body : old));
      return [202, body];
    },
    "GET /api/v3/config/naming": () => [200, mine().names],
    "PUT /api/v3/config/naming": ({ body }) => {
      mine().names = body;
      return [202, body];
    },
  };
}
