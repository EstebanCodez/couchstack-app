// Is there a newer qBittorrent or Jellyfin? The other three get theirs by themselves.
import { findNewer, update } from "../versions.js";

const when = "When Windows asks about Windows PowerShell, click Yes.";
const words = {
  qbittorrent: { says: `It closes for a minute, and then your downloads go on. ${when}`, address: "https://www.qbittorrent.org/" },
  jellyfin: { says: `It takes a few minutes, and nobody can watch in the meantime. ${when}`, address: "https://jellyfin.org/" },
};

export const versions = Object.entries(words).map(([type, { says, address }]) => ({
  id: `newer.${type}`,
  needs: ["pc", type],
  name: (stack) => `No newer ${stack[type].name} found`, // also when Windows couldn't look. So it doesn't say that yours is the newest

  async look(stack) {
    const found = await findNewer(stack, type);
    if (!found) return null;
    const { name } = stack[type];
    const news = { later: true, wrong: `${name} ${found.version} is out.` };
    if (found.isBig) return { ...news, why: "It's a big step from the one you have, so Couchstack doesn't do that for you. Read on its website what to do first.", open: { name: `the ${name} website`, address } };
    return { ...news, why: "Newer versions fix mistakes and security holes.", button: `Update ${name}`, says };
  },

  fix: (stack) => update(stack, type),
}));
