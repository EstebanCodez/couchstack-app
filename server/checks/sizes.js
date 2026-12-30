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
      why: "Some copies are 30 GB or more, and they can fill your drive.",
      button: "Set limits",
      says: "That's 2.5 GB at most for an hour of 1080p video.",
    };
  },

  async fix(stack) {
    await limitSizes(stack[type]);
    await dropRemux(stack[type]);
  },
}));
