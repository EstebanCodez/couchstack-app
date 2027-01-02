// One box for movies and shows. Asks both apps and mixes the answers.
import { Problem } from "./apps.js";
import { findMovies } from "./radarr.js";
import { findShows } from "./sonarr.js";

export async function search({ radarr, sonarr }, words) {
  if (!words) throw new Problem("Type a title first.", 400);
  if (!radarr && !sonarr) throw new Problem("Connect Radarr or Sonarr first, under Apps.", 400);
  const answers = await Promise.allSettled([
    radarr ? findMovies(radarr, words) : [],
    sonarr ? findShows(sonarr, words) : [],
  ]);
  // Is one closed? Then there's a red note about that on the page already, and this only says what you miss.
  const isClosed = ({ reason }) => reason?.what === "closed";
  if (answers.every(isClosed)) throw new Problem("Can't search right now.");
  const problems = answers
    .map((answer, i) => (isClosed(answer) ? `Can't search for ${["movies", "shows"][i]} right now.` : answer.reason?.message))
    .filter(Boolean);
  if (problems.length === answers.length) throw new Problem(problems.join(" "));
  const found = bestFirst(answers, words);
  // Is only one of the two connected? Then nobody looked for the other half, and an empty page has to say so.
  if (!found.length && !problems.length && !(radarr && sonarr)) {
    const [kind, others, app] = radarr ? ["movie", "shows", "Sonarr"] : ["show", "movies", "Radarr"];
    problems.push(`No ${kind} with that name. To search for ${others} too, connect ${app} on your PC, under Apps.`);
  }
  return { found, problems };
}

// Exactly what you typed goes on top. After that a movie, a show, a movie, a show.
function bestFirst(answers, words) {
  const place = (item, i) => (plain(item.title) === plain(words) ? -1 : i);
  return answers
    .flatMap((answer) => (answer.value ?? []).map((item, i) => ({ item, place: place(item, i) })))
    .sort((a, b) => a.place - b.place)
    .map(({ item }) => item);
}

// "The Phantom Empire!" and "phantom empire" are the same thing to a person. So are "&" and "and".
const plain = (text) => text.toLowerCase().replaceAll("&", " and ").replace(/^(the|an?) /, "").replace(/[^\p{L}\p{N}]/gu, "");
