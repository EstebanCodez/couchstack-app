// Do downloads go through the VPN? The light on the main page has worked that out already.
import { Problem } from "../apps.js";
import { checkVpn, readVpn, syncProton } from "../qbittorrent.js";

export const vpn = {
  id: "vpn",
  needs: ["qbittorrent"],
  // Without a VPN box we can only see that it's tied to the VPN. That's a seatbelt, not proof. So don't promise more.
  name: ({ box }) => (box ? "The VPN" : "qBittorrent tied to your VPN"),

  async look(stack) {
    const { qbittorrent, box, pc } = stack;
    let light = box ? box.light() : await checkVpn(qbittorrent, pc);
    const now = !box && light.state === "off" ? await readVpn(stack) : {};
    // Did you turn on Proton VPN a second ago? Then it gets picked now, and not at the end of the minute.
    if (now.next) {
      await syncProton(stack).catch(() => {});
      light = await checkVpn(qbittorrent, pc);
    }
    if (light.state === "on" && !light.note) return null; // on, with a note: Proton VPN is on a server that can block downloads
    // The light says why it can't tell. The one of the VPN box only does when a key is wrong. For the rest it looks again by itself.
    if (light.state === "unknown") throw light.problem ?? new Problem(light.note?.words ?? "Can't check your VPN yet. Check again in a minute.");
    // Proton VPN is only the answer when qBittorrent waits for it, or for its first VPN. Did you pick another one, or is another one
    // on that you can pick? Then it isn't.
    const proton = now.isComing ? "coming" : !now.isWaiting || now.cards.length ? undefined : now.proton ? "here" : now.hasFailed ? "failed" : undefined;
    return { proton, todo: light.note.todo, later: light.note.later, wrong: `${light.note.title}.`, why: light.note.words, open: box ? undefined : { name: "VPN", address: "vpn.html" } };
  },
};
