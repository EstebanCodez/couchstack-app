// Does Jellyfin look in all of its folders?
import { ask } from "../apps.js";
import { lookNow } from "../jellyfin.js";
import { until } from "../wait.js";

export const library = {
  id: "library",
  needs: ["jellyfin"],
  name: () => "Jellyfin's folders",

  async look({ jellyfin }) {
    const [libraries, seen] = await Promise.all([
      ask(jellyfin, "/Library/VirtualFolders"),
      ask(jellyfin, "/Library/PhysicalPaths"),
    ]);
    if (!libraries.length) {
      return {
        wrong: "Jellyfin has no libraries yet.",
        why: "So it has nothing to show, however much you download.",
        open: jellyfin,
        steps: [
          "In Jellyfin, open Dashboard > Libraries and click Add Media Library.",
          "Make one for movies and one for shows. Give them the same folders that Radarr and Sonarr use.",
        ],
      };
    }
    // A folder that was empty at the start is on the first list, and not on the second. Neither is one inside another folder
    // of the same library. But that's fine, because what's in there shows up anyway.
    const skipped = libraries.flatMap(({ Locations }) => Locations.filter((folder) => !seen.includes(folder) && !outerOf(folder, Locations)));
    if (!skipped.length) return null;

    // Is it inside the folder of another library? Then that one gets everything in it, and looking again never helps.
    const all = libraries.flatMap((one) => one.Locations);
    const inner = skipped.find((folder) => outerOf(folder, all));
    if (inner) {
      const outer = outerOf(inner, all);
      return {
        wrong: `Jellyfin skips ${inner}.`,
        why: `It's inside ${outer}, and that's the folder of another library. That one gets everything in it, so this library stays empty.`,
        open: jellyfin,
        steps: [
          "Every library needs a folder of its own, next to the others. Like C:\\data\\media\\movies for movies, and C:\\data\\media\\tv for shows.",
          `In Jellyfin, open Dashboard > Libraries and find the library that has ${outer}. Are its own movies or shows together in one folder in there? Then click the three dots on it and pick Manage library. Add that one folder, and take ${outer} off.`,
          `No folder like that? Then ${inner} has to move out of ${outer}. Does Radarr or Sonarr use it? Don't drag it in File Explorer, because then that app can't find it. Make a new folder outside ${outer}, and add it in that app under Settings > Media Management.`,
          `Let that app do the moving, one at a time: Edit, the last button behind the Path box, pick the new Root Folder, Update Path, Save, Yes, Move the Files. Is ${inner} empty? Then take it off the list in that app. In Jellyfin, find the library that has ${inner}. Add the new folder there, and take ${inner} off.`,
        ],
      };
    }
    return {
      wrong: `Jellyfin skips ${skipped.join(" and ")}.`,
      why: "That folder was empty when Jellyfin first looked, and it didn't come back. So what lands there never shows up.",
      button: "Look again",
      says: "Jellyfin goes through all its folders again. An empty one still gets skipped, so wait until there's something in it.",
    };
  },

  async fix(stack) {
    await lookNow(stack.jellyfin);
    await until(async () => !(await library.look(stack)), 20);
  },
};

// Is this folder inside one of the others? Then you get that one.
const outerOf = (folder, others) =>
  others.find((other) => other !== folder && ["\\", "/"].some((slash) => folder.startsWith(bare(other) + slash)));
const bare = (folder) => folder.replace(/[\\/]$/, ""); // a whole drive is "D:\", with the slash on it already
