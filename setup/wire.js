// Five empty practice apps in, a working set out. Run it again and it finds nothing to do.
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { dropRemux, limitSizes, putYearInNames } from "../server/limits.js";
import { connect, links } from "../server/links.js";
import { addFolder, setLogin } from "./basics.js";
import { setUpJellyfin } from "./jellyfin.js";
import { checkName, openPractice, waitFor } from "./practice.js";
import { sendMovie, testAllLinks } from "./proof.js";
import { passwordFromLog, setUpQbittorrent } from "./qbittorrent.js";

const folder = process.argv[2] ?? "C:\\practice";
let news = 0;

// Does one thing and says how it went: added, changed or already there.
async function step(what, work) {
  try {
    const result = await work();
    if (result === "added" || result === "changed") news++;
    console.log(`${what}: ${result}`);
  } catch (error) {
    stop(what, error);
  }
}

function stop(what, error) {
  console.error(`${what}: stopped here. ${error.message}`);
  process.exit(1);
}

const { stack, password } = await openPractice(folder).catch((error) => stop("Reading .env", error));
const { radarr, sonarr, prowlarr, qbittorrent, jellyfin } = stack;
const who = { name: "practice", password }; // the same for all five
const folders = { movies: "/data/media/movies", tv: "/data/media/tv" }; // that's what the containers call them

await step("Waiting for all five", async () => {
  await Promise.all(Object.values(stack).map(waitFor));
  await checkName(radarr, "/api/v3/system/status");
  await checkName(sonarr, "/api/v3/system/status");
  await checkName(prowlarr, "/api/v1/system/status");
  return "awake";
});

await step("qBittorrent's password, folder and key", () => setUpQbittorrent(qbittorrent, who, "/data/downloads", passwordFromLog));
await step("Radarr's login", () => setLogin(radarr, "/api/v3/config/host", who));
await step("Sonarr's login", () => setLogin(sonarr, "/api/v3/config/host", who));
await step("Prowlarr's login", () => setLogin(prowlarr, "/api/v1/config/host", who));

await step("Radarr's folder", () => addFolder(radarr, "/data/media/movies"));
await step("Sonarr's folder", () => addFolder(sonarr, "/data/media/tv"));
await step("Radarr's sizes", () => limitSizes(radarr));
await step("Sonarr's sizes", () => limitSizes(sonarr));
await step("No whole discs in Radarr", () => dropRemux(radarr));
await step("The year in Sonarr's folder names", () => putYearInNames(sonarr));

await step("Jellyfin's user, libraries and key", () => setUpJellyfin(jellyfin, who, folders));

for (const link of links) {
  await step(`${stack[link.from].name} to ${stack[link.to].name}`, () => connect(stack, link));
}

// So your own page can use the practice copy too: npm start C:\practice
const all = Object.values(stack);
const lines = all.map((app) => `${app.type.toUpperCase()}_API_KEY=${app.key}`);
const list = all.map(({ name, type, address }) => ({ name, type, address, key: `${type.toUpperCase()}_API_KEY` }));
await writeFile(path.join(folder, "secrets.env"), lines.join("\n") + "\n");
await writeFile(path.join(folder, "apps.json"), JSON.stringify(list, null, 2) + "\n");

await step("Testing the links", () => testAllLinks(stack));
await step("Sending a movie through", () => sendMovie(stack, folder));

console.log(news ? "Done. Everything is connected." : "Done. There was nothing left to do.");
