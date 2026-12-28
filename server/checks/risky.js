// Does qBittorrent skip files that can hide a virus?
import { ask } from "../apps.js";

// A normal video never needs these. The first ones do something to your PC when you open them. The others can hide one of those.
// .com isn't here. qBittorrent looks at the names of folders too, and those can end in the address of a website.
const kinds = [
  "exe", "scr", "pif", "msi", "msix", "appx", "jar", "cpl", "chm", "scf", "reg", "lnk", "url",
  "bat", "cmd", "ps1", "vbs", "vbe", "js", "jse", "wsf", "wsh", "hta",
  "iso", "img", "vhd", "vhdx", "zip", "zipx", "rar", "r[0-9][0-9]", "7z", "tar", "gz", "tgz", "bz2", "arj", "lzh",
];

// Its list is one long text, with one name on each line. A * means: whatever comes before it.
async function read(qbittorrent) {
  const { excluded_file_names_enabled: isOn, excluded_file_names: text = "" } = await ask(qbittorrent, "/api/v2/app/preferences");
  return { isOn, list: text.split("\n").map((line) => line.trim()).filter(Boolean) };
}

export const risky = {
  id: "risky",
  needs: ["qbittorrent"],
  name: () => "Risky files in qBittorrent",

  // Did you make your own list? Then what's on it is up to you, as long as it stops programs.
  async look({ qbittorrent }) {
    const { isOn, list } = await read(qbittorrent);
    if (isOn && list.some((line) => line.toLowerCase() === "*.exe")) return null;
    return {
      later: true,
      wrong: "qBittorrent doesn't block risky files.",
      why: "A fake movie can be a program, or a .zip with a virus in it.",
      button: "Block them",
      says: "New downloads skip programs, scripts, and packed files like .zip and .rar. Normal videos, subtitles and music still come in. You can change the list in qBittorrent, under Tools > Options > Downloads.",
    };
  },

  // What you had on the list stays on it.
  async fix({ qbittorrent }) {
    const { list } = await read(qbittorrent);
    const names = [...new Set([...list, ...kinds.map((kind) => `*.${kind}`)])];
    const wanted = JSON.stringify({ excluded_file_names_enabled: true, excluded_file_names: names.join("\n") });
    await ask(qbittorrent, "/api/v2/app/setPreferences", { method: "POST", form: { json: wanted } });
  },
};
