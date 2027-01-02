// Turns the pretend PC into an empty one: none of the five programs is on it, and no folders either.
import { goodSettings } from "./world.js";

// Radarr, Sonarr and Prowlarr when nobody has touched them yet. No login, so they hand out their key to anybody.
function newOne() {
  const settings = goodSettings();
  for (const size of settings.sizes) delete size.maxSize; // no limits
  settings.profiles[1].items[2].allowed = true; // whole discs are welcome
  return { ...settings, login: false, who: null, folders: [], sites: [], names: { seriesFolderFormat: "{Series Title}" } };
}

const newApps = () => ({
  radarr: newOne(),
  sonarr: { ...newOne(), isOld: true }, // the one that winget has is too old for a new qBittorrent
  prowlarr: newOne(),
  qbittorrent: { who: null, keys: 0 },
  jellyfin: { isNew: true, who: null, folders: [], skipped: [], keys: [] },
});

// Does somebody have a few of them already? Then say which ones are missing.
export function emptyPC(world, missing = Object.keys(world.setup)) {
  const settings = newApps();
  for (const type of missing) {
    world.setup[type] = settings[type];
    world.programs[type] = "missing";
    world.moods[type] = "closed";
  }
  world.programs.proton = "missing"; // it can come along with the five
  if (missing.includes("qbittorrent")) {
    world.network = { dht: true, listen_port: 6881, current_network_interface: "", save_path: "C:\\Users\\YOU\\Downloads" };
  }
  Object.assign(world, { onDisk: [], list: [], sleepsAfter: 5 });
}
