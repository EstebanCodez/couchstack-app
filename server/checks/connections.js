// Can the apps reach each other? Each app has a test for its own links, so we let it use that.
import { isAwake, noAnswerFrom } from "../apps.js";
import { connect, links, otherOne, whatsWrong } from "../links.js";

const words = {
  "radarr-qbittorrent": ["Radarr can't get into qBittorrent.", "Films you add won't download."],
  "sonarr-qbittorrent": ["Sonarr can't get into qBittorrent.", "Shows you add won't download."],
  "prowlarr-radarr": ["Prowlarr can't get into Radarr.", "Radarr won't hear about the search sites you add in Prowlarr."],
  "prowlarr-sonarr": ["Prowlarr can't get into Sonarr.", "Sonarr won't hear about the search sites you add in Prowlarr."],
  "radarr-jellyfin": ["Radarr can't tell Jellyfin about new films.", "It can take hours before you see them there."],
  "sonarr-jellyfin": ["Sonarr can't tell Jellyfin about new episodes.", "It can take hours before you see them there."],
};

// It works, and with another qBittorrent than the one this page knows. Which one is right? Only you can say, so there's no button.
function twoOfThem(from, to, other) {
  const { host } = new URL(to.address);
  return {
    wrong: `${from.name} uses another ${to.name}, at ${other.address}.`,
    why: `The VPN light only looks at the one at ${host}. So what goes to the other one can go around your VPN, and nobody tells you.`,
    open: from,
    steps: [
      `Is ${host} the right one? In ${from.name}, open Settings > Download Clients and click on "${other.name}". Untick Enable, and save. Then look again.`,
      `Is ${other.address} the right one? Then give this page that address and its key, under My apps.`,
    ],
  };
}

export const connections = links.map((link) => {
  const id = `${link.from}-${link.to}`;
  const [wrong, why] = words[id];
  return {
    id,
    needs: [link.from, link.to],
    name: (stack) => `${stack[link.from].name} to ${stack[link.to].name}`,

    async look(stack) {
      const [from, to] = [stack[link.from], stack[link.to]];
      if (!(await isAwake(to))) throw noAnswerFrom(to); // then a red link says nothing about the link
      const other = await otherOne(stack, link);
      if (other) return twoOfThem(from, to, other);
      const said = await whatsWrong(stack, link);
      if (!said) return null;
      return {
        wrong,
        why: `${why} ${said}`,
        button: "Connect them",
        says: `This gives ${from.name} the address and the key of ${to.name}.`,
      };
    },

    fix: (stack) => connect(stack, link),
  };
});
