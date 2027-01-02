// The translator. It turns what the apps say into sentences.
import { withoutKeys } from "./apps.js";

const stoppedIt = "qBittorrent stopped it, probably because the drive is full. Free up space on the drive your downloads go to, then click it in qBittorrent and press Start.";

// What qBittorrent calls it, and what it means. "downloading" isn't here, because that one gets a number.
const downloadWords = {
  metaDL: "Getting the details. That can take a few minutes.",
  stalledDL: "Nobody is sharing it right now. qBittorrent keeps trying.",
  queuedDL: "Waiting for its turn.",
  stoppedDL: "Paused in qBittorrent. Press Start there.",
  checkingDL: "Checking the files that are already here.",
  checkingResumeData: "Checking the files that are already here.",
  blocked: "Your VPN server can block this. On your PC, switch to a P2P server first.", // that's our own word
  error: stoppedIt,
  missingFiles: "qBittorrent can't find its files. If they're on a drive that isn't plugged in, plug it in and press Start there. Or pick another copy.",
};

// The same, for next to a big number. There's less room there.
const shortWords = { metaDL: "Getting the details." };

// When a copy is no good, this is how you swap it.
const swapIt = "On your PC, click Pick another copy.";
const findRest = "Give it ten minutes to find the rest. If it doesn't, click Pick another copy on your PC."; // see leftovers.js
const pickIt = "In APP, open Activity > Queue and click the Manual Import button in its row (the person icon). Make sure the box in front of your file is checked. If something in that row is red, click it and fill it in. Then click Import.";

// A piece of what Radarr or Sonarr says when a finished file won't go into your library.
// Met a new one? Add a line.
const translations = [
  ["Not enough free space", "Your drive is full. Free up space and it'll continue."],
  ["already imported at", `The rest wasn't in this download, or can't be used. ${findRest}`],
  ["No files found are eligible for import", `Downloaded, but APP can't use it. ${swapIt}`],
  ["qBittorrent is reporting an error", stoppedIt],
  ["Manual Import required", `Downloaded, but APP isn't sure what it is. ${pickIt}`],
  ["Automatic import is not possible", `Downloaded, but APP isn't sure what it is. ${pickIt}`],
  ["Single episode file contains all episodes", `Downloaded, but APP can't tell which episode is which. ${pickIt}`],
  ["Caution: Found", `That's not a video. It can be a virus, so don't open it. ${swapIt}`],
  ["Sample", `That was only a short clip. ${swapIt}`],
  ["movies expected in this release", `Downloaded, but APP can't use it. ${swapIt}`],
  ["episodes expected in this release", `Episodes are missing in this copy, or can't be used. ${findRest}`],
];

// Radarr asks qBittorrent once a minute. So when a download is in, it can still be saying what it saw before that.
const oldNews = /stalled with no connections|downloading metadata|magnet link/;

// Something wrong with the app itself. Then nothing can start, whatever you ask for.
export const troubles = {
  DownloadClientCheck: "APP can't reach qBittorrent, so this can't start. On your PC, open Setup.",
  IndexerSearchCheck: "APP has no search sites that work, so it can't find anything. On your PC, open Setup.",
};

// One movie or show. The first question that gets a yes decides.
export function describe({ app, here, lines, health, wanted, out, searching, justStarted, looked, added, downloads, paused }) {
  const started = lines.filter((line) => line.downloadId); // the others are found, and wait for their turn
  if (here) return describeSecond({ app, lines: started, downloads, paused });
  if (started.length) return describeDownload({ app, lines: started, downloads, paused });
  if (!wanted) return { words: `On the list, but ${app} isn't looking for it.`, state: "idle" };
  if (!out) return { words: `Not out yet. Once it is, ${app} downloads the first good copy.`, state: "waiting" };

  const trouble = health.map((one) => troubles[one.source]).find(Boolean);
  if (trouble === troubles.DownloadClientCheck && downloads === null) return { words: "Waiting for qBittorrent to answer.", state: "stuck" }; // the note at the top says what to do
  if (trouble) return { words: trouble.replace("APP", app), state: "stuck" };
  if (lines.length) return { words: "Found a copy. Starting soon.", state: "waiting", percent: 0 };

  // It can take a minute before something it found shows up as a download. Don't say "nothing there" too soon.
  const minutes = (Date.now() - new Date(looked ?? added)) / 60_000;
  const isBack = new Date(justStarted) > new Date(looked ?? added); // it stopped and started again after that
  if (searching || (minutes < 1.5 && !isBack)) return { words: "Looking for a good copy.", state: "searching" };
  if (justStarted) return { words: `${app} started a moment ago. Give it a minute.`, state: "waiting", isLost: true };
  if (!looked) return { words: `${app} hasn't searched for it yet.`, state: "looking" };
  return {
    words: "No good download found.",
    state: "looking",
    looked: `Last searched ${amount(minutes)} ago`,
  };
}

// Radarr or Sonarr says this when a copy isn't better than the one you have.
export const notBetter = /^Not an? (upgrade|quality revision upgrade|Custom Format upgrade) for existing/;

// Episodes missing in that download? You have them all now, so that's over.
export const nothingMissing = /already imported at|episodes expected in this release/;

// You have it, and you picked another copy. So there can be a download too. The old one stays until the new one is in.
function describeSecond({ app, lines, downloads, paused }) {
  const isOver = (line) => messagesOf(line).some((text) => notBetter.test(text) || nothingMissing.test(text));
  const over = new Set(lines.filter(isOver).map((line) => line.downloadId)); // an old one like that says nothing about the others
  const rest = lines.filter((line) => !over.has(line.downloadId));
  const isGoing = downloads instanceof Map || (downloads === null && rest.some((line) => line.trackedDownloadState === "downloading")); // null: no answer
  if (!rest.length || !isGoing) return { words: "Ready.", state: "ready" };
  return secondWords(describeDownload({ app, lines: rest, downloads, paused }));
}
export const secondWords = ({ words, left, state, ...more }) => ({ ...more, words: `Ready. Other copy: ${words}`, left: `Another copy. ${left ?? words}`, state: "ready", second: state }); // second: what that other one is doing

// lines are its lines in the queue. A whole season is one download with a line for each episode.
export function describeDownload({ app, lines, downloads, paused }) {
  if (downloads === "not connected") {
    if (lines.some((line) => messagesOf(line).length)) return describeMove(app, lines); // the app knows what's wrong
    return { words: "Sent to qBittorrent. To see the download progress, connect qBittorrent on your PC, under Apps.", state: "waiting" };
  }
  if (!downloads) return { words: "Waiting for qBittorrent to answer.", state: "stuck", isLost: true }; // on the page, its bar stays where it was

  const ids = new Set(lines.map((line) => line.downloadId)); // a Set keeps each one once
  const known = [...ids].map((id) => downloads.get(id)).filter(Boolean);
  if (!known.length) return describeMove(app, lines); // qBittorrent is done with it
  const going = known.filter(({ state }) => state !== "gone");
  if (!going.length) return { words: "It's not in qBittorrent anymore.", state: "stuck", isLost: true };

  const done = [...ids].filter((id) => !downloads.has(id)).map((id) => lines.find((line) => line.downloadId === id).size ?? 0); // episodes that are done
  const percent = percentOf(going, done);
  if (paused) return { words: `Paused at ${percent}%. Waiting for your VPN.`, left: "Paused. Waiting for your VPN.", state: "stuck", percent };
  const busy = going.find((one) => one.state === "downloading") ?? going[0];
  const quiet = (Date.now() / 1000 - busy.last_activity) / 60; // minutes since the last piece came in
  if (["metaDL", "stalledDL"].includes(busy.state) && quiet > 1440) {
    const advice = "If your PC and VPN were on, open the VPN page on your PC. If nothing is wrong there, nobody is sharing this copy, so click Pick another copy.";
    return { words: `Nothing has downloaded for ${amount(quiet)}. ${advice}`, state: "stuck", percent };
  }
  const still = (Date.now() / 1000 - busy.since) / 60; // minutes that it's doing this
  if (busy.state === "metaDL" && still > 10) { // that's a lot for this
    const advice = "On your PC, check the VPN page first. If your VPN is on, close qBittorrent with File > Exit and open it again.";
    return { words: `No details yet after ${amount(still)}. ${advice}`, state: "stuck", percent };
  }
  const isConnecting = busy.state === "stalledDL" && still < 2; // it has to find people first
  if (downloadWords[busy.state] && !isConnecting) return { words: downloadWords[busy.state], left: shortWords[busy.state], state: "stuck", percent };
  const longest = Math.max(...going.map((one) => one.eta)); // a few episodes at once? Then the slowest one counts
  const left = timeLeft(longest);
  return { words: `Downloading, ${percent}%. ${left}`.trim(), left: left || "Downloading.", state: "downloading", percent }; // left is for next to a big number
}

function describeMove(app, lines) {
  const said = [...new Set(lines.flatMap(messagesOf))].join(" "); // twelve episodes can all say the same thing
  if (!said) return { words: "Moving to your library.", state: "waiting", percent: 100 };
  const known = translations.find(([piece]) => said.includes(piece));
  return { words: known ? known[1].replaceAll("APP", app) : `${app} says: ${withoutKeys(said)}`, state: "stuck" };
}

// Radarr and Sonarr give a list of messages, sometimes with only a title, or one sentence somewhere else.
export function messagesOf(line) {
  const list = line.statusMessages ?? [];
  const messages = list.flatMap((one) => one.messages);
  if (messages.length) return messages;
  if (list.length) return list.map((one) => one.title);
  return line.errorMessage && !oldNews.test(line.errorMessage) ? [line.errorMessage] : [];
}

function percentOf(going, done) {
  const add = (what) => going.reduce((sum, one) => sum + Math.max(one[what], 0), 0);
  const all = done.reduce((sum, size) => sum + size, add("size"));
  return all ? Math.min(99, Math.floor(100 * (1 - add("amount_left") / all))) : 0;
}

// qBittorrent says 100 days when it has no idea.
function timeLeft(seconds) {
  return seconds < 8_640_000 ? `About ${amount(seconds / 60)} left.` : "";
}

// Minutes in, "6 minutes" or "3 hours" or "2 days" out.
export function amount(minutes) {
  if (minutes < 1) return "a minute";
  if (minutes < 90) return say(minutes, "minute");
  if (minutes < 48 * 60) return say(minutes / 60, "hour");
  return say(minutes / 1440, "day");
}

function say(number, word) {
  const rounded = Math.round(number);
  return `${rounded} ${word}${rounded === 1 ? "" : "s"}`;
}

// "8 GB" or "740 MB". These are the numbers that Windows shows too.
export function inBytes(bytes) {
  const GB = bytes / 1024 ** 3;
  if (GB >= 10) return `${Math.round(GB)} GB`;
  if (GB >= 0.9995) return `${Number(GB.toFixed(1))} GB`;
  return `${Math.max(1, Math.round(GB * 1024))} MB`;
}
