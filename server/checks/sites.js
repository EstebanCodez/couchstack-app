// Is there anywhere to search? You add sites in Prowlarr, and it hands them to Radarr and Sonarr.
import { ask } from "../apps.js";
import { until } from "../wait.js";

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
          "Is there one already? Then it's switched off. Click its wrench and check the Enable box.",
        ],
      };
    }
    const things = empty.map((app) => (app.type === "radarr" ? "movies" : "shows")).join(" or ");
    const names = empty.map((app) => app.name);
    return {
      wrong: `${names.join(" and ")} can't search anywhere.`,
      why: `Your search sites are in Prowlarr, and it sends them to Radarr and Sonarr. That didn't happen here, so no ${things} get found.`,
      button: "Send them over",
      says: `Does another card say that Prowlarr can't get into ${names.join(" or ")}? Then do that one first. Is this card still here after that? Then none of your sites has ${things}. In Prowlarr, open Indexers and click Add Indexer, to add one that does.`,
    };
  },

  async fix(stack) {
    await ask(stack.prowlarr, "/api/v1/command", { method: "POST", send: { name: "ApplicationIndexerSync", forceSync: true } });
    await until(async () => !(await sites.look(stack)), 15);
  },
};
