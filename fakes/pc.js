// A pretend PC. All of them but Jellyfin left a settings file on it, and it knows which door each app has.
// On an empty one it can also get the five programs, start them and make folders.
import { setTimeout as wait } from "node:timers/promises";
import { cardsOf, soon } from "./world.js";

const byThemselves = ["radarr", "prowlarr", "jellyfin"]; // Windows starts these, the moment they're there

// How qBittorrent 5.3 writes it. Is there no key yet, or is its web page off? Then that line isn't there.
const iniOf = ({ keys, isOff }, port) => {
  const lines = ["[AutoRun]", "enabled=false", "[WebUI]", `Port=${port}`, !isOff && "Enabled=true", keys && "APIKey=pretend-key"];
  return lines.filter(Boolean).join("\r\n");
};

export function pretendPC(world) {
  const portOf = (type) => new URL(world.addresses[type]).port;
  const start = (type) => {
    delete world.programs[type];
    delete world.moods[type];
  };

  return {
    doorsOf: (type) => [portOf(type)],
    readConfig: async (name) => {
      const type = name.toLowerCase();
      if (type === "jellyfin") return null;
      if (world.programs[type] && !world.left.includes(type)) return null; // it only gets this file when it runs for the first time
      if (type === "qbittorrent") return iniOf(world.setup.qbittorrent, portOf(type));
      return `<Config>
  <Port>${portOf(type)}</Port>
  <ApiKey>pretend-key</ApiKey>
  <UrlBase></UrlBase>
</Config>`;
    },

    sleepsAfter: async () => world.sleepsAfter,
    stayAwake: async () => (world.sleepsAfter = 0),
    cardsUp: () => cardsOf(world).map(({ name }) => name).filter((name) => !world.asleep.includes(name)),
    makeFolder: async (folder) => world.onDisk.push(folder),

    drives: async () => world.drives,
    has: (type) => world.programs[type] !== "missing",
    findPrograms: async () => { // these are on it, and not where we look first
      for (const type of world.elsewhere ?? []) world.programs[type] = undefined;
    },
    async install(types) {
      await wait(world.secondsEach * 1000); // you click Yes
      const count = (more) => world.secondsEach && (world.isInstalling = Number(world.isInstalling ?? 0) + more);
      count(1);
      for (const type of types) {
        if (type === "proton") {
          Object.assign(world, { vpn: false, proton: { port: null, killSwitch: false, p2p: true } }); // you still have to sign in
          // It takes a lot longer than the others, and nobody waits for it.
          soon({ secondsEach: world.secondsEach * 20 }, () => {
            world.programs.proton = "new";
            count(-1);
          });
          continue;
        }
        await wait(world.secondsEach * 1000);
        world.programs[type] = "new";
        if (byThemselves.includes(type)) start(type);
      }
      if (!types.includes("proton")) count(-1);
    },
    versionOf: async (type) => world.versions?.[type]?.mine ?? null,
    allVersions: async (type) => (world.lists = (world.lists ?? 0) + 1, world.versions[type].all),
    isOpen: async (type) => world.moods[type] !== "closed",
    async update(type, version) {
      if (world.saysNo) throw world.saysNo; // you clicked No
      // The real one says that it worked, and then the old one is still there.
      if (type !== "qbittorrent" || world.moods.qbittorrent === "closed") world.versions[type].mine = version;
      (world.updated ??= []).push(`${type} ${version}`);
      if (type !== "jellyfin" || !world.startsSlowly) return;
      world.moods.jellyfin = "rubbish"; // a page that says that it's starting
      setTimeout(() => delete world.moods.jellyfin, 300);
    },
    isInstalling: async () => Number(world.isInstalling ?? 0), // how many are busy
    readProton: async () => ({ ...world.proton, port: world.proton.p2p === false ? null : world.proton.port }), // there's no port on the wrong server
    otherVpn: async () => world.otherVpn ?? null,
    async open(type) {
      if (type === "proton") return soon(world, () => (world.vpn = true));
      if (type === "qbittorrent" && !world.setup.qbittorrent.who) return; // no settings file: then it runs, and its web page is off
      soon(world, () => start(type));
    },
    async makeFolders(places) {
      world.onDisk = [...new Set([...world.onDisk, ...Object.values(places)])];
    },

    // Settings files, for before they run the first time. For these three that's while Windows gets them, so then it's too late.
    async keepInside(name) {
      const type = name.toLowerCase();
      if (world.programs[type] === "missing") world.setup[type].host.bindAddress = "127.0.0.1";
    },
    async writeFirstSettings(who, card, folder, wasGone) {
      if (world.setup.qbittorrent.who && !wasGone) return; // it has some already
      world.setup.qbittorrent.who = who;
      Object.assign(world.network, { current_network_interface: card, save_path: folder });
    },
  };
}

// Windows keeps a list of what starts with your PC.
export function pretendLogin(isOn = false) {
  const login = { turns: [], isOff: false, isOn: () => isOn, isBlocked: () => login.isOff, turn: (on) => login.turns.push((isOn = on)) };
  return login;
}
