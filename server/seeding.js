// Out of the box, qBittorrent shares a finished download forever. With this it stops after five minutes, and Radarr and Sonarr clean up.
import { ask } from "./apps.js";
import { findLink, links } from "./links.js";

// Not zero. Sometimes we have to help a download into your library, and Sonarr looks once a minute. This way we're always first.
const minutes = 5;
const fromButton = [1440, 10080]; // a day and a week
const slow = 100 * 1024;

// It does this once. After that it's yours: whatever you change in qBittorrent stays the way you want it.
// seeding is what's in seeding.json. Is qBittorrent or Radarr closed? Then nothing changed, and we try again in a minute.
export async function stopSeeding({ stack, seeding, save }) {
  const { qbittorrent } = stack;
  if (seeding.isSet || !qbittorrent) return;
  const ours = links.filter((link) => link.to === "qbittorrent" && stack[link.from]);
  const forms = await Promise.all(ours.map((link) => findLink(stack, link)));
  if (!forms.some(Boolean)) return; // nobody there to clean up yet
  const now = await ask(qbittorrent, "/api/v2/app/preferences");

  const send = fromBefore(seeding, now);
  if (!hasOwnLimit(seeding, now)) {
    await cleanUp(stack, ours, forms);
    Object.assign(send, { max_seeding_time_enabled: true, max_seeding_time: minutes, max_ratio_act: 0 }); // 0 means: only stop. The others throw things away
  }
  if (Object.keys(send).length) await ask(qbittorrent, "/api/v2/app/setPreferences", { method: "POST", form: { json: JSON.stringify(send) } });
  for (const name of Object.keys(seeding)) delete seeding[name];
  seeding.isSet = true;
  await save();
}

// Did you pick a limit in qBittorrent yourself, for a site that wants you to share longer? Then that one counts.
function hasOwnLimit(seeding, now) {
  const isFromButton = "goSlow" in seeding && fromButton.includes(now.max_seeding_time);
  return (now.max_seeding_time_enabled && !isFromButton) || now.max_ratio_enabled || now.max_inactive_seeding_time_enabled;
}

// Couchstack 0.8 had a button for this, and it could slow down your uploads. Did it stop halfway? Then you get your own speed back.
const fromBefore = ({ before = null }, now) => (before !== null && now.up_limit === slow ? { up_limit: before } : {});

// Radarr and Sonarr take a stopped download out of qBittorrent, with its files, once it's safe in your library.
// They do that by themselves, unless somebody switched it off.
async function cleanUp(stack, ours, forms) {
  for (const [i, form] of forms.entries()) {
    if (form?.removeCompletedDownloads !== false) continue;
    const send = { ...form, removeCompletedDownloads: true };
    await ask(stack[ours[i].from], `${ours[i].list}/${form.id}?forceSave=true`, { method: "PUT", send });
  }
}
