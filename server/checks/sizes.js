// Can they pick giant files?
import { dropRemux, limitSizes, picksGiants } from "../limits.js";

export const sizes = ["radarr", "sonarr"].map((type) => ({
  id: `sizes-${type}`,
  needs: [type],
  name: (stack) => `File sizes in ${stack[type].name}`,

  async look(stack) {
    if (!(await picksGiants(stack[type]))) return null;
    return {
      wrong: `${stack[type].name} may pick giant files.`,
      why: "Some copies of a movie are 30 GB or more, and nothing tells it to leave those alone.",
      button: "Set limits",
      says: "1080p gets a limit of 42 MB a minute, about 5 GB for a two-hour movie. Copies of whole discs (Remux) are switched off.",
    };
  },

  async fix(stack) {
    await limitSizes(stack[type]);
    await dropRemux(stack[type]);
  },
}));
