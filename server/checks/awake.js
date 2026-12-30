// Does this PC fall asleep by itself? Then downloads stop, and nobody can find it.
import { isOnThisPC } from "../apps.js";
import { amount } from "../words.js";

export const awake = {
  id: "awake",
  needs: ["pc", "qbittorrent"],
  name: () => "Sleep settings",

  async look({ pc, qbittorrent }) {
    const minutes = isOnThisPC(qbittorrent) ? await pc.sleepsAfter() : 0; // downloads elsewhere? Then this PC may sleep
    if (!minutes) return null;
    return {
      wrong: `This PC falls asleep after ${amount(minutes)}.`,
      why: "Then downloads stop, and your TV and phone can't find it.",
      button: "Keep it awake",
      says: "It stays on while it's plugged in. A laptop still sleeps when you close it.",
    };
  },

  fix: ({ pc }) => pc.stayAwake(),
};
