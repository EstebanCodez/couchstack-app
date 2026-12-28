// Is there a good place for films and shows? And do downloads land on the same drive?
import { ask, isOnThisPC, Problem } from "../apps.js";
import { enough, howFull, isFull } from "../room.js";
import { freshList } from "./complaints.js";
import { newHome, useNewHome } from "./newhome.js";

const GB = 1024 ** 3;
const example = { radarr: "C:\\data\\media\\movies", sonarr: "C:\\data\\media\\tv" };

export const folders = ["radarr", "sonarr"].map((type) => ({
  id: `folder-${type}`,
  needs: [type],
  name: (stack) => `${stack[type].name}'s folder`,

  async look(stack) {
    const app = stack[type];
    const all = await ask(app, "/api/v3/rootfolder");
    if (!all.length) {
      return {
        wrong: `${app.name} has no folder to put things in.`,
        why: "Without one you can't add anything.",
        open: app,
        steps: [`In ${app.name}, open Settings > Media Management.`, `Click Add Root Folder and pick one, like ${example[type]}.`],
      };
    }
    // The worst problem comes first, whichever folder it's about.
    const first = (check) => all.map((folder) => check(app, folder, all)).find(Boolean);
    return first(gone) ?? first(nearlyFull) ?? leftBehind(app, await freshList(app)) ?? inOneDrive(app, all, stack.jellyfin);
  },

  // Only the card about OneDrive has a button.
  async fix(stack) {
    const app = stack[type];
    const all = await ask(app, "/api/v3/rootfolder");
    if (all.length && inOneDrive(app, all, stack.jellyfin)?.button) await useNewHome(stack, app, all); // or else somebody was first
  },
}));

export function gone(app, folder) {
  if (folder.accessible !== false) return null;
  return {
    wrong: `${app.name} can't open ${folder.path}.`,
    why: "Nearly always the drive isn't plugged in, or the folder got another name. Until it's back, what's in it won't play.",
    open: app,
    steps: [
      "Is it on a drive that you plug in? Plug it in. It needs the same letter as before.",
      "Did you move the folder, or give it another name? In File Explorer, put it back the way it was.",
      "Press Check again.",
    ],
    more: { title: "Does it have to stay in its new place?", steps: newPlace(app) },
  };
}

// A new folder on the list isn't enough. Every film and show remembers its own place, and Jellyfin has a list too.
const newPlace = (app) => [
  `In ${app.name}, open Settings > Media Management, click Add Root Folder and pick the new place.`,
  "Do you have films or shows in another folder that's fine? Then don't use Select All in the next steps. Tick only what lived in the old one.",
  `Open ${app.type === "radarr" ? "Movies and click Edit Movies" : "Series and click Select Series"}. Click Select All, then Edit at the bottom, and pick the new Root Folder. When it asks about the files, click "No, I'll Move the Files Myself".`,
  ...(app.type === "radarr" ? ["Open Movies > Collections. Is there anything on it? Click Select All, pick the new Root Folder at the bottom, and click Update Selected."] : []),
  "Is the old folder still on that list under Settings > Media Management? Click the cross next to it.",
  "In Jellyfin, open Dashboard > Libraries. Click the three dots on the library, then Manage library. Add the new folder, and take the old one off.",
];

// You added the new place, and some films still point to the old one. The app has that on its own list.
function leftBehind(app, list) {
  const found = list.find((one) => ["RootFolderCheck", "MovieCollectionRootFolderCheck"].includes(one.source));
  if (!found) return null;
  return {
    wrong: `Some things in ${app.name} still point to a folder that's gone.`,
    why: `It says: ${found.message}. It can't find those files, and it can't put new ones there.`,
    open: app,
    steps: newPlace(app),
  };
}

// Is there a folder outside OneDrive too? Then new films go there, so all is well.
function inOneDrive(app, all, jellyfin) {
  if (!all.every((folder) => /[\\/]OneDrive/i.test(folder.path))) return null;
  const things = app.type === "radarr" ? "films" : "shows";
  const card = {
    later: true, // it works like this, so it can wait
    wrong: `Your ${things} are in OneDrive.`,
    why: "OneDrive uploads all of them. To save room, it can also take some off your PC, and then those won't play.",
  };
  // We can make a folder on this PC, and not on another one or in a container.
  if (all.every((folder) => /^[a-z]:/i.test(folder.path)) && [app, jellyfin ?? app].every(isOnThisPC)) {
    if (!jellyfin) {
      return {
        ...card,
        open: { name: "Apps", address: "setup.html" },
        steps: ["Press Go to Apps, and connect Jellyfin.", "Come back here. Then there's a button that does the rest."],
      };
    }
    const makes = `This makes the folder ${newHome(app, all)}, and tells ${app.name} and Jellyfin about it.`;
    const stays = `The ones you have stay in OneDrive${app.type === "sonarr" ? ", with their new episodes" : ""}.`;
    const more = {
      title: `Want to be sure the ${things} you have keep playing?`,
      steps: [
        `In File Explorer, right-click the folder with your ${things}, and pick Properties. Size is all of them. Size on disk is what's on your PC now.`,
        "Do you have room for the difference, and 20 GB on top? Then right-click that folder again, and pick Always keep on this device.",
      ],
    };
    return { ...card, button: "Use a new folder", says: `${makes} New ${things} you add here go there. ${stays}`, more };
  }
  return {
    ...card,
    open: app,
    steps: [
      `On the PC with ${app.name}, make a folder outside OneDrive, like ${example[app.type]}.`,
      "Put any small file in it, because Jellyfin skips an empty folder.",
      `In Jellyfin, open Dashboard > Libraries. Click the three dots on the one with your ${things}, then Manage library.`,
      "Click the plus next to Folders, add the new folder, and click OK. Leave the old one in.",
      `In ${app.name}, open Settings > Media Management. Click Add Root Folder, and pick the new folder.`,
    ],
  };
}

// Windows can throw away its own leftovers. That only makes room on its own drive.
const cleanUp = [
  "Press Open Storage, below these steps. That's a page in Windows.",
  "Click Temporary files, and wait for the list. Don't see it? Click Show more categories first.",
  "Is Downloads ticked? Untick it, because those are your own files. Do you still want something from the Recycle Bin? Untick that too.",
  "Click Remove files. Then come back here, and press Check again.",
];

export function nearlyFull(app, folder, all) {
  if (!isFull(app, folder, all)) return null;
  const canCleanUp = isOnThisPC(app) && /^c:/i.test(folder.path);
  return {
    wrong: howFull(folder),
    why: `What you have still plays, but something new may not fit. Make ${Math.ceil((enough - folder.freeSpace) / GB)} GB of room, and a film of two hours fits again. Did Add ask for more? Then go by that number.`,
    open: canCleanUp ? { name: "Storage", address: "ms-settings:storagesense" } : undefined, // that's Windows' own name for that page
    steps: [
      ...(canCleanUp ? cleanUp : []),
      `${canCleanUp ? "Not enough? " : ""}Open Library, at the top of this page, and pick Biggest first. Click something you've seen, and then Remove.`,
    ],
    more: {
      title: "Do you delete things in Radarr and Sonarr yourself?",
      steps: [
        "Then the download in qBittorrent stays, and you don't get the room back. qBittorrent can stop sharing after a week, so they clean up there too.",
        "In qBittorrent, open Tools > Options > BitTorrent.",
        'Under Seeding Limits, tick "When total seeding time reaches", and fill in 10080 minutes. That\'s a week.',
        "Below that, pick Stop torrent, and click OK. From then on, Radarr and Sonarr clean up there. Your library keeps its films.",
      ],
    },
  };
}

export const drives = {
  id: "drives",
  needs: ["qbittorrent"],
  name: () => "One drive for everything",

  async look({ qbittorrent, radarr, sonarr }) {
    const { save_path } = await ask(qbittorrent, "/api/v2/app/preferences");
    const homes = []; // where your films and shows live
    const names = []; // in a VPN box, qBittorrent has other names for its folders. These say what they are on your PC
    for (const app of [radarr, sonarr].filter(Boolean)) {
      homes.push(...(await ask(app, "/api/v3/rootfolder")).map((folder) => folder.path));
      names.push(...(await ask(app, "/api/v3/remotepathmapping")));
    }
    const drive = driveOf(names.find((one) => `${save_path}/`.startsWith(one.remotePath))?.localPath ?? save_path);
    const other = homes.find((home) => driveOf(home) !== drive);
    if (!other) return null;
    if ([drive, driveOf(other)].some((one) => !one || one.startsWith("/"))) throw new Problem(`I can't see which drive ${save_path} is on.`);
    const theirs = [...new Set(homes.map(driveOf))].join(" and ");

    // Films on one drive and shows on another? Then moving the downloads only turns it around.
    if (homes.some((home) => driveOf(home) === drive)) {
      return {
        later: true,
        wrong: `Your films and shows are on more than one drive: ${theirs}.`,
        why: `Downloads land on drive ${drive}. So whatever goes to another one gets copied, and while you share it, it takes up its space twice.`,
        steps: ["Is there room for all of it on one drive? Then keep everything together there.", "No room? Then leave it like this. It works, it only costs some space."],
      };
    }
    return {
      later: true,
      wrong: `Downloads land on drive ${drive}, and your ${[radarr && "films", sonarr && "shows"].filter(Boolean).join(" and ")} are on drive ${theirs}.`,
      why: "So everything gets copied from one drive to the other. While you share it, it takes up its space twice.",
      open: qbittorrent,
      steps: ["In qBittorrent, open Tools > Options > Downloads.", `Scroll down to Default Save Path. Pick a folder on drive ${driveOf(other)}, but not one with films or shows in it.`],
    };
  },
};

// "C:\data" gives C, and "\\NAS\films" gives \\NAS. In a container there are no drives, so "/data/films" gives /DATA.
const driveOf = (folder) => /^[a-z](?=:)|^\\\\[^\\]+|^\/[^/]+/i.exec(folder)?.[0].toUpperCase();
