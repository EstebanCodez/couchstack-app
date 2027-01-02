// Settings that keep downloads small and folders clear. Radarr and Sonarr don't come with them.
import { ask, Problem } from "./apps.js";
import { pickProfile } from "./radarr.js";
import { until } from "./wait.js";

// In MB per minute. 42 is about 5 GB for a two-hour movie. Below 8 it's usually a fake.
const limits = { minSize: 8, preferredSize: 35, maxSize: 42 };
const limited = ["HDTV-1080p", "WEBDL-1080p", "WEBRip-1080p", "Bluray-1080p"];

// The ones that are too big, or have no limit at all. "Not under 42" catches both. "Over 42" would miss the second kind.
const isTooBig = (one) => limited.includes(one.quality.name) && !(one.maxSize && one.maxSize <= limits.maxSize);

export async function tooBig(app) {
  const all = await ask(app, "/api/v3/qualitydefinition");
  if ("minSize" in all[0]) return all.filter(isTooBig);

  // Sonarr 5 takes the limits in the same place, but shows them in its profiles. Some items there are groups.
  const { items } = await pickProfile(app);
  const wrong = items.flatMap((one) => (one.quality ? one : one.items)).filter(isTooBig);
  return wrong.flatMap(({ quality, minSize, preferredSize, maxSize }) =>
    all.filter((one) => one.quality.name === quality.name).map((one) => ({ ...one, minSize, preferredSize, maxSize })));
}

export async function limitSizes(app) {
  const wrong = await tooBig(app);
  if (!wrong.length) return "already there";
  // Did you pick a smaller size yourself? Then that stays, and only the top comes down.
  for (const one of wrong) Object.assign(one, one.preferredSize < limits.preferredSize ? { maxSize: limits.maxSize } : limits);
  await ask(app, "/api/v3/qualitydefinition/update", { method: "PUT", send: wrong });

  // For a few seconds it still shows the old numbers. Wait for the new ones, so we know it worked.
  const done = await until(async () => (await tooBig(app)).length === 0, 20);
  if (!done) throw new Problem(`${app.name} didn't keep the new limits. Try again in a minute.`);
  return "changed";
}

// Remux is a whole disc in one file, 30 GB and up. HD-1080p lets it in.
export async function allowsRemux(app) {
  return remuxIn(await pickProfile(app)).length > 0;
}

export async function dropRemux(app) {
  const profile = await pickProfile(app);
  const found = remuxIn(profile);
  if (!found.length) return "already there";
  for (const one of found) one.allowed = false;
  // "Upgrade until" can't point at one that's off. Then it gets the best one that's left, and that's the last one on the list.
  if (found.some((one) => one.quality.id === profile.cutoff)) {
    const best = profile.items.findLast((one) => one.allowed);
    if (best) profile.cutoff = best.quality?.id ?? best.id; // a group has a number of its own
  }
  await ask(app, `/api/v3/qualityprofile/${profile.id}`, { method: "PUT", send: profile });
  return "changed";
}

// Some items are groups and have no quality of their own.
const remuxIn = (profile) => profile.items.filter((one) => one.allowed && one.quality?.name.includes("Remux"));

// Two shows can have the same name. With the year in the folder name, Jellyfin can tell them apart.
// There are more ways to write a year. And a show's number from TheTVDB, IMDb or TMDB is even better.
// Sonarr also has {Series TitleWithoutYear}, and that one doesn't count.
export async function namesHaveYear(sonarr) {
  return /(?<!Without)Year|(Tvdb|Imdb|Tmdb)Id/i.test((await ask(sonarr, "/api/v3/config/naming")).seriesFolderFormat);
}

export async function putYearInNames(sonarr) {
  if (await namesHaveYear(sonarr)) return "already there";
  const names = await ask(sonarr, "/api/v3/config/naming");
  // {Series Title} becomes {Series TitleYear}. The rest is yours, like a folder for every letter, so that stays.
  // Does it say {series title}? Then Sonarr writes every name in small letters, so the new word goes in the same way.
  names.seriesFolderFormat = names.seriesFolderFormat
    .replace(/Without(?=Year)/i, "")
    .replace(/Title(The)?(?=[:}])/, "$&Year")
    .replace(/title(the)?(?=[:}])/, "$&year")
    .replace(/TITLE(THE)?(?=[:}])/, "$&YEAR");
  await ask(sonarr, "/api/v3/config/naming", { method: "PUT", send: names });
  return "changed";
}

// Can it pick giant files?
export async function picksGiants(app) {
  const [big, remux] = await Promise.all([tooBig(app), allowsRemux(app)]);
  return big.length > 0 || remux;
}

// Of everything a profile lets in, what can one minute take at most? In MB.
// No limit? Then it can be a whole disc in one file, and a 4K disc holds twice as much.
export async function mostPerMinute(app, profile) {
  const sizes = await ask(app, "/api/v3/qualitydefinition");
  const mostOf = (one) => {
    const { name } = one.quality;
    const disc = name.includes("2160p") ? 700 : 350;
    const limit = one.maxSize || sizes.find((size) => size.quality.name === name)?.maxSize; // 0 is no limit either
    return Math.min(limit || disc, disc);
  };
  const allowed = profile.items.filter((one) => one.allowed);
  return Math.max(...allowed.flatMap((one) => (one.quality ? one : one.items)).map(mostOf));
}
