// Two shows can have the same name. Does the year go in the folder?
import { namesHaveYear, putYearInNames } from "../limits.js";

export const names = {
  id: "names",
  needs: ["sonarr"],
  name: () => "Names of show folders",

  async look({ sonarr }) {
    if (await namesHaveYear(sonarr)) return null;
    return {
      later: true,
      wrong: "Jellyfin may mix up two shows with the same name.",
      why: "Sonarr doesn't put the year in the names of its folders.",
      button: "Add the year",
      says: "New shows get a folder like Pioneer One (2010).",
    };
  },

  fix: ({ sonarr }) => putYearInNames(sonarr),
};
