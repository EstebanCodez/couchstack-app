// Is there anywhere to search? You add sites in Prowlarr, and it hands them to Radarr and Sonarr.
import { ask, Problem } from "../apps.js";
import { until } from "../wait.js";

// What each app looks for, and the numbers that sites use for that.
const kinds = { radarr: { things: "movies", from: 2000 }, sonarr: { things: "shows", from: 5000 } };

export const sites = {
  id: "sites",
  needs: ["prowlarr"],
  name: () => "Search sites",

  async look({ prowlarr, radarr, sonarr }) {
    const empty = [];
    for (const app of [radarr, sonarr].filter(Boolean)) {
      const known = await ask(app, "/api/v3/indexer");
      if (!known.some((site) => site.enableAutomaticSearch)) empty.push(app);
    }
    if (!empty.length) return null;

    const mine = await ask(prowlarr, "/api/v1/indexer");
    if (!mine.some((site) => site.enable)) {
      return {
        wrong: "Prowlarr has no sites to search.",
        why: "Without one, nothing you add can be found.",
        open: prowlarr,
        steps: [
          "In Prowlarr, open Indexers and click Add Indexer. Which ones is up to you.",
          "If there's one already, it's switched off. Click its wrench and check the Enable box.",
        ],
      };
    }
    const things = empty.map((app) => kinds[app.type].things).join(" or ");
    const names = empty.map((app) => app.name);
    const reasons = await Promise.all(empty.map((app) => whyNot(prowlarr, app, mine)));
    if (reasons.every((reason) => reason === "nothing there")) {
      const other = empty.length === 1 && [radarr, sonarr].find((app) => app && app !== empty[0]);
      const why = `${other ? `Your ${kinds[other.type].things} work already. ` : ""}For ${things}, add a site that has them.`;
      return {
        wrong: `None of your search sites has ${things}.`,
        why,
        tip: why, // for the page with your last things
        todo: other ? `Now add a site with ${things}` : undefined,
        open: prowlarr,
        steps: [
          `In Prowlarr, open Indexers and click Add Indexer. Pick a site that has ${things}.`,
          `If one of yours does have ${things}, click Sync App Indexers there. That tries it again.`,
        ],
      };
    }
    if (reasons.includes("no answer")) {
      return {
        wrong: `Your search sites don't answer ${names.join(" or ")}.`,
        why: "A site can be down, or it turns away people with a VPN.",
        button: "Try again",
        open: prowlarr,
        steps: [
          "In Prowlarr, open Indexers and click Test All Indexers. The ones with a problem turn red.",
          "Is it down? Try again later, or add another site. If they all turn red, pick another server in your VPN's program.",
        ],
      };
    }
    return {
      wrong: `${names.join(" and ")} can't search anywhere.`,
      why: `Your search sites are in Prowlarr, and it sends them to Radarr and Sonarr. That didn't happen yet, so no ${things} are found.`,
      button: "Sync sites",
      says: `This can take a minute. If another card says that Prowlarr can't get into ${names.join(" or ")}, fix that one first.`,
    };
  },

  async fix(stack) {
    const job = await ask(stack.prowlarr, "/api/v1/command", { method: "POST", send: { name: "ApplicationIndexerSync", forceSync: true } });
    // Radarr and Sonarr try every site before they take it. With one site that was 12 seconds, so a few can take a minute.
    const isDone = await until(async () => ["completed", "failed"].includes((await ask(stack.prowlarr, `/api/v1/command/${job.id}`)).status), 90);
    if (!isDone) throw new Problem("Prowlarr is still trying your sites. Check again in a minute.");
  },
};

// Radarr says no to a site without movies, and Prowlarr only writes that in its log. So look there.
async function whyNot(prowlarr, { type }, mine) {
  const { from } = kinds[type];
  const hasIt = ({ capabilities }) => !capabilities?.categories || capabilities.categories.some(({ id }) => id >= from && id < from + 1000);
  if (!mine.some((site) => site.enable && hasIt(site))) return "nothing there";
  const log = await ask(prowlarr, "/api/v1/log?page=1&pageSize=100&sortKey=time&sortDirection=descending&level=warn").catch(() => null);
  const said = (log?.records ?? []).filter(({ logger, message }) => logger?.toLowerCase() === `${type}v3proxy` && /No Results in|Invalid Request/.test(message));
  // Only what it said the last time. Is there a gap of 15 seconds? Then what's before that was about another try.
  const gap = said.findIndex(({ time }, i) => i > 0 && new Date(said[i - 1].time) - new Date(time) > 15_000);
  const last = gap === -1 ? said : said.slice(0, gap);
  if (!last.length) return null;
  return last.every(({ message }) => message.includes("No Results in")) ? "nothing there" : "no answer";
}
