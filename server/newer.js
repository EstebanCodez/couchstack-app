// Is there a newer version? GitHub knows, because that's where the setup files are.
import { readFile } from "node:fs/promises";

const about = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
const repo = about.repository.replace("github:", "");
const day = 24 * 60 * 60 * 1000;

// Where people get it.
export const newest = `https://github.com/${repo}/releases/latest`;

// Where we ask. Nobody filled in their own repo yet? Then there's nothing to ask.
const usualReleases = repo.startsWith("YOUR_") ? null : `https://api.github.com/repos/${repo}/releases/latest`;

// Gives you a function. Call it as often as you like, because it only asks GitHub once a day.
export function watchReleases(releases = usualReleases, mine = about.version) {
  let found = {};
  let askedAt = 0;

  return async function newer() {
    if (!releases || Date.now() - askedAt < day) return found;
    try {
      const answer = await fetch(releases, { signal: AbortSignal.timeout(5000) });
      if (!answer.ok && answer.status !== 404) return found; // GitHub says "not now". Keep what you knew, and ask again next time
      const { tag_name: tag } = await answer.json(); // like "v0.2.0"
      // numeric puts 0.10.0 after 0.9.0. Without it, the 1 would come before the 9.
      const isNewer = tag && rank(tag).localeCompare(rank(`v${mine}`), "en", { numeric: true }) > 0;
      found = isNewer ? { version: tag.slice(1), link: newest } : {};
      askedAt = Date.now();
    } catch {
      // No internet, or GitHub is down. Everything else still works, so don't bother anybody with it.
    }
    return found;
  };
}

// A test version, like 0.2.0-beta.1, comes before the real 0.2.0. The alphabet thinks it comes after, so the real one gets a z.
const rank = (version) => (version.includes("-") ? version : `${version}-z`);
