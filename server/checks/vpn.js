// Do downloads go through the VPN? The light at the top of the page has worked that out already.
import { Problem } from "../apps.js";
import { checkVpn } from "../qbittorrent.js";

export const vpn = {
  id: "vpn",
  needs: ["qbittorrent"],
  // Without a VPN box we can only see that it's tied to the VPN. That's a seatbelt, not proof. So don't promise more.
  name: ({ box }) => (box ? "The VPN" : "qBittorrent tied to your VPN"),

  async look({ qbittorrent, box, pc }) {
    const light = box ? box.light() : await checkVpn(qbittorrent, pc);
    if (light.state === "on") return null;
    // The light says why it can't tell. The one of the VPN box doesn't, but that one looks again by itself.
    if (light.state === "unknown") throw light.problem ?? new Problem("I can't tell yet. Look again in a minute.");
    return { later: light.note.later, wrong: `${light.note.title}.`, why: light.note.words, open: box ? undefined : { name: "Your VPN", address: "vpn.html" } };
  },
};
