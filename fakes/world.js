// What the five pretend apps know. They share it, the way the real ones share your drive.

const card = (name, value, ...addresses) => ({ name, value, addresses });
const oneMovie = (number, title, year, minutes, poster) => ({ number, title, year, minutes, poster });
const oneShow = (number, title, year, minutes, episodes, poster) => ({ number, title, year, minutes, episodes, poster });

// Settings without anything wrong. Change one to break it.
const movies = "C:\\data\\media\\movies";
const tv = "C:\\data\\media\\tv";
const downloads = "C:\\data\\downloads";
const you = { name: "practice", password: "popcorn" }; // who may come in
const pretendSite = { name: "A pretend site", enable: true, enableAutomaticSearch: true };
const sizes = ["HDTV-1080p", "WEBDL-1080p", "WEBRip-1080p", "Bluray-1080p", "Bluray-2160p"];
const web = ["WEBDL-1080p", "WEBRip-1080p"].map((name) => ({ quality: { name }, allowed: true }));
export const goodSettings = (folder) => ({
  login: true, // does it ask for one?
  who: you,
  host: { launchBrowser: true, bindAddress: "*" }, // the rest of the screen with the login on it
  complaints: [], // what's on its own list of problems
  folders: [folder],
  sites: [{ ...pretendSite }], // where it can search. Prowlarr hands these out
  links: [],
  sizes: sizes.map((name, i) => ({ id: i + 1, quality: { name }, minSize: 8, preferredSize: 35, maxSize: 42 })),
  profiles: [
    { id: 1, name: "Any", items: [{ quality: { name: "Remux-1080p" }, allowed: true }] },
    { id: 4, name: "HD-1080p", items: [
      { quality: { name: "Bluray-1080p" }, allowed: true },
      { name: "WEB 1080p", items: web, allowed: true }, // some items are a group, and have no quality of their own
      { quality: { name: "Remux-1080p" }, allowed: false },
    ] },
  ],
  names: { seriesFolderFormat: "{Series TitleYear}" },
});

export function makeWorld() {
  return {
    // Everything you can find. All of these are old, and free to watch legally in the USA.
    movies: [
      oneMovie(964, "The Phantom of the Opera", 1925, 107, "opera"),
      oneMovie(58129, "The Phantom Carriage", 1921, 108, "carriage"),
      oneMovie(27717, "The Phantom Planet", 1961, 82, "planet"),
      oneMovie(23293, "Phantom from Space", 1953, 73, "space"),
      oneMovie(653, "Nosferatu", 1922, 94, "nosferatu"),
      oneMovie(10331, "Night of the Living Dead", 1968, 96, "living"),
      oneMovie(19, "Metropolis", 1927, 148, null), // some movies have no poster, in real life too
      oneMovie(961, "The General", 1926, 79, "general"),
      oneMovie(3085, "His Girl Friday", 1940, 92, "friday"),
      oneMovie(4808, "Charade", 1963, 113, "charade"),
    ],
    // For shows, episodes says how many there are in each season.
    shows: [
      oneShow(135911, "The Phantom Empire", 1935, 20, [12], "empire"),
      oneShow(170551, "Pioneer One", 2010, 30, [6], "pioneer"),
      oneShow(76479, "One Step Beyond", 1959, 25, [22, 37, 36], null),
    ],
    list: [], // what you asked for
    freeSpace: 200 * 1024 ** 3,
    freeIn: {}, // for one folder, when it isn't the same everywhere
    otherNames: [], // when qBittorrent lives in a box: what its folders are called on your PC
    others: [], // downloads in qBittorrent that Radarr and Sonarr know nothing about
    stopped: [], // and the ones that you stopped, or threw out
    thrownOut: [],
    vpn: true,
    proton: { port: 41202, killSwitch: true, p2p: true }, // what Proton VPN writes down
    vpnAddresses: ["10.2.0.2"],
    cards: [card("Wi-Fi", "wireless_32768", "192.168.1.20"), card("Ethernet", "ethernet_32769", "192.168.1.21"), card("Loopback Pseudo-Interface 1", "loopback_0", "127.0.0.1")],
    asleep: [], // the names of the ones that are there, but not connected
    // A few settings in qBittorrent. The card is what it's tied to. The last two are the files that it skips.
    network: { dht: true, listen_port: 41202, current_network_interface: "vpn-card", save_path: downloads, excluded_file_names_enabled: true, excluded_file_names: "*.exe" },
    box: null, // makeBox() from box.js, for qBittorrent in a VPN box
    setup: {
      radarr: goodSettings(movies),
      sonarr: goodSettings(tv),
      prowlarr: { login: true, who: you, host: {}, complaints: [], sites: [{ ...pretendSite }], links: [] },
      qbittorrent: { who: you, keys: 1 },
      jellyfin: { who: you, folders: [movies, tv], skipped: [], keys: ["Couchstack"] },
    },
    // The PC itself. empty.js takes things away from it.
    drives: [{ name: "C:", free: 63e9 }, { name: "D:", free: 900e9 }], // null on a Mac
    sleepsAfter: 0, // minutes. 0 means never
    onDisk: [downloads, movies, tv], // the folders that are there
    programs: {}, // radarr: "missing", or "new" when it's there and never ran
    left: [], // the ones you uninstalled once. Then their settings are still there
    secondsEach: 0, // how long it takes to get one program, or to start one
    addresses: {}, // where each pretend app is, once it's running
    moods: {}, // try radarr: "closed", sonarr: "slow", or jellyfin: "rubbish"
  };
}

// Find one by its title: movie(world, "Nosferatu")
export const movie = (world, title) => world.movies.find((one) => one.title === title);
export const show = (world, title) => world.shows.find((one) => one.title === title);

// Put something on the list. stage goes: looking, downloading, moving, here.
export function put(world, item, extra = {}) {
  const asked = {
    ...item,
    id: Math.max(0, ...world.list.map((one) => one.id)) + 1,
    wanted: false,
    stage: "looking",
    percent: 0,
    asked: new Date().toISOString(),
    looked: undefined,
    seasons: [], // for shows: the seasons you picked
    have: 0, // for shows: how many episodes are here already
    ...extra,
  };
  world.list.push(asked);
  return asked;
}

// Somebody pressed "Find and download". Like the real ones, it only writes down that it looked when it's done.
export const lookAgain = (item) => Object.assign(item, { searching: true, began: minutesAgo(0), times: (item.times ?? 0) + 1 });

// Radarr's and Sonarr's to-do list. what turns an item into the part that says which one it's about.
export const searches = (items, name, what) =>
  items.filter((item) => item.began).map((item) => ({
    name,
    status: item.searching ? "started" : "completed",
    queued: item.began,
    body: what(item),
  }));

// The network cards in this PC. When the VPN is off, its card is gone.
export const cardsOf = ({ cards, vpn, vpnAddresses }) => (vpn ? [...cards, card("ProtonVPN", "vpn-card", ...vpnAddresses)] : cards);

// qBittorrent only uses the card it's tied to. Is that one gone? Then nothing comes in.
export function canDownload(world) {
  const tiedTo = world.network.current_network_interface;
  if (world.isDeaf) return false; // it started before your VPN, or your VPN stopped for a moment
  return !tiedTo || cardsOf(world).some((one) => one.value === tiedTo);
}

// On a real PC a program needs a moment to start. In the tests it doesn't.
export const soon = ({ secondsEach }, work) => (secondsEach ? setTimeout(work, secondsEach * 1000) : work());

export const isShow = (item) => Boolean(item.episodes);
export const minutesAgo = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();

// How a download looks from Radarr or Sonarr.
export const queueLine = (item) => ({
  downloadId: item.downloadId ?? `PRETEND${item.id}`,
  added: item.found ?? item.asked, // when it found this copy
  trackedDownloadState: item.stage === "moving" ? "importing" : "downloading",
  size: 10_000,
  // One for each file. That something is missing isn't about a file, so then it's only a title.
  statusMessages: [item.said ?? []].flat().map((text) => (/expected in this release/.test(text) ? { title: text, messages: [] } : { title: item.title, messages: [text] })),
});

// How the same download looks from qBittorrent. It writes the id in small letters.
export const download = (world, item) => ({
  hash: (item.downloadId ?? `pretend${item.id}`).toLowerCase(),
  state: item.forced ? "forcedDL" : canDownload(world) && !item.dead ? "downloading" : "stalledDL", // forced: you pressed Force Start
  dlspeed: canDownload(world) && !item.dead ? 2_000_000 : 0,
  size: 10_000,
  progress: item.percent / 100,
  completion_on: item.percent === 100 ? Math.floor(Date.now() / 1000) - 30 : -1, // when it was done, in seconds
  amount_left: (100 - item.percent) * 100,
  eta: item.dead || !canDownload(world) ? 8_640_000 : (100 - item.percent) * 6, // seconds. The big number means: no idea
  last_activity: Math.floor(Date.now() / 1000) - (item.dead ? 3 * 86_400 : 0), // in seconds too. Three days ago, or now
});
