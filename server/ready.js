// Something you asked for can be watched now. Your page says so, and nobody looks at that all evening. So Windows tells you too.
import { isIn, readStatus } from "./status.js";

export function makeReady({ stack, tell }) {
  const coming = new Map(); // what isn't here yet, and the date of the newest file that you had before
  const here = new Map(); // the same date, for what was complete already
  let lastLook = Infinity; // the first time, nothing is news

  return async function lookForReady() {
    const now = Date.now();
    const isFresh = ({ came }) => new Date(came) > lastLook; // it came in after the last time
    const { asked } = await readStatus(stack, "localhost");
    const news = [];
    for (const item of asked) {
      const name = `${item.kind} ${item.number}`;
      if (!isIn(item)) {
        if (!coming.has(name)) coming.set(name, isFresh(item) ? here.get(name) : item.came); // Jellyfin can need longer than we do
        continue;
      }
      // No new file? Then it stopped, and what you had is still what you have. Was it done so fast that we never saw it coming?
      // Then its date tells.
      const before = coming.get(name);
      const isNew = coming.has(name) ? before !== item.came : here.get(name) !== item.came && isFresh(item);
      const isMore = here.has(name) || (item.kind === "movie" && Boolean(before));
      if (isNew) news.push({ ...item, isMore });
      coming.delete(name);
      here.set(name, item.came);
    }
    lastLook = now;
    if (!news.length) return;
    const isInJellyfin = news.every((one) => one.link); // no Jellyfin, or it's closed? Then you can't watch it yet
    tell(isInJellyfin ? "Ready to watch" : "In your library", capital(new Intl.ListFormat("en").format(news.map(nameOf))), { isQuiet: true, seenOn: ["/", "/index.html"] });
  };
}

// isMore: you had it already, and now there's a new episode, or another copy.
const nameOf = ({ kind, title, isMore }) => (!isMore ? title : kind === "show" ? `more of ${title}` : `the other copy of ${title}`);
const capital = (words) => words[0].toUpperCase() + words.slice(1);
