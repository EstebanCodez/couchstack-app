// The translator. It turns what the apps say into sentences.

// What qBittorrent calls it, and what it means. "downloading" isn't here, because that one gets a number.
const downloadWords = {
  metaDL: "Getting the details. That can take a few minutes.",
  stalledDL: "Waiting for somebody to send it. It keeps trying by itself.",
  queuedDL: "Waiting for its turn.",
  stoppedDL: "Paused in qBittorrent. Press start there and it carries on.",
  checkingDL: "Checking what's here already.",
};

// When a copy is no good, this is how you swap it.
const swapIt = "click Pick another copy next to it, on your PC.";
const pickIt = "In APP, open Activity > Queue and click the little person in its row. Make sure your file has a tick. Is a box behind it red? Click that, and fill it in. Then click Import.";

// A piece of what Radarr or Sonarr says when a finished file won't go into your library.
// Met a new one? Add a line.
const translations = [
  ["Not enough free space", "Your drive is full. Make some room and it carries on."],
  ["already imported at", `The rest wasn't in this download, or it's no good. To look for it, ${swapIt}`],
  ["No files found are eligible for import", `This copy is in, but APP found no video in it that it can use. To get another one, ${swapIt}`],
  ["qBittorrent is reporting an error", "qBittorrent gave up on it. Nearly always the drive is full. Make some room, then press start there."],
  ["Manual Import required", `It's in, but APP isn't sure what it is. ${pickIt}`],
  ["Automatic import is not possible", `It's in, but APP isn't sure what it is. ${pickIt}`],
  ["Single episode file contains all episodes", `It's in, but APP can't tell which episode is which. ${pickIt}`],
  ["Caution: Found", `That's not a video. It can be a virus, so don't open it. To get another copy, ${swapIt}`],
  ["Sample", `That was only a short clip. To get another copy, ${swapIt}`],
  ["movies expected in this release", `This copy is in, but APP found no video in it that it can use. To get another one, ${swapIt}`],
  ["episodes expected in this release", `Episodes are missing in this copy, or they're no good. To get another one, ${swapIt}`],
];

// Radarr asks qBittorrent once a minute. So when a download is in, it can still be saying what it saw before that.
const oldNews = /stalled with no connections|downloading metadata|magnet link/;

// Something wrong with the app itself. Then nothing can start, whatever you ask for.
export const troubles = {
  DownloadClientCheck: "APP can't reach qBittorrent, so nothing can start. Is it open? Then click Setup, on your PC.",
  IndexerSearchCheck: "APP can't look for it, because none of its search sites work right now. On your PC, click Setup.",
};

// One film or show. The first question that gets a yes decides.
export function describe({ app, here, lines, health, wanted, out, searching, justStarted, looked, added, downloads, paused }) {
  const started = lines.filter((line) => line.downloadId); // the others are found, and wait for their turn
  if (here) return describeSecond({ app, lines: started, downloads, paused });
  if (started.length) return describeDownload({ app, lines: started, downloads, paused });
  if (!wanted) return { words: `On the list, but ${app} isn't looking for it.`, state: "idle" };
  if (!out) return { words: "Not out yet. It starts looking by itself.", state: "waiting" };

  const trouble = health.map((one) => troubles[one.source]).find(Boolean);
  if (trouble) return { words: trouble.replace("APP", app), state: "stuck" };
  if (lines.length) return { words: `${app} found one, but hasn't started on it yet. That goes by itself.`, state: "waiting" };

  // It can take a minute before something it found shows up as a download. Don't say "nothing there" too soon.
  const minutes = (Date.now() - new Date(looked ?? added)) / 60_000;
  if (searching || minutes < 1.5) return { words: "Looking for it now.", state: "waiting" };
  if (justStarted) return { words: `${app} started a moment ago. Give it a minute.`, state: "waiting" };
  if (!looked) return { words: `${app} hasn't searched for it yet.`, state: "looking" };
  return {
    words: "Couldn't find a good copy.",
    state: "looking",
    looked: `Looked everywhere ${amount(minutes)} ago`,
  };
}

// Radarr or Sonarr says this when a copy isn't better than the one you have.
export const notBetter = /^Not an? (upgrade|quality revision upgrade|Custom Format upgrade) for existing/;

// Episodes missing in that download? You have them all now, so that's over.
const nothingMissing = /already imported at|episodes expected in this release/;

// You have it, and you picked another copy. So there can be a download too. The old one stays until the new one is in.
function describeSecond({ app, lines, downloads, paused }) {
  const isQuiet = !lines.length || !(downloads instanceof Map) || lines.some((line) => messagesOf(line).some((text) => notBetter.test(text) || nothingMissing.test(text)));
  if (isQuiet) return { words: "Ready.", state: "ready" };
  return secondWords(describeDownload({ app, lines, downloads, paused }));
}
export const secondWords = ({ words, percent }) => ({ words: `You can watch it. About the other copy: ${words}`, state: "ready", percent, second: true });

// lines are its lines in the queue. A whole season is one download with a line for each episode.
export function describeDownload({ app, lines, downloads, paused }) {
  if (downloads === "not connected") {
    if (lines.some((line) => messagesOf(line).length)) return describeMove(app, lines); // the app knows what's wrong
    return { words: "qBittorrent has this one. To see how far it is, connect qBittorrent on your PC, under Apps.", state: "waiting" };
  }
  if (!downloads) return { words: "qBittorrent has this one, but it isn't telling me how far it is. Is it closed? Then the download waits until it's back.", state: "stuck" };

  const ids = new Set(lines.map((line) => line.downloadId)); // a Set keeps each one once
  const going = [...ids].map((id) => downloads.get(id)).filter(Boolean);
  if (!going.length) return describeMove(app, lines); // qBittorrent is done with it

  const percent = percentOf(going);
  if (paused) return { words: `Paused at ${percent}%. It waits for the VPN.`, state: "stuck", percent };
  const busy = going.find((one) => one.state === "downloading") ?? going[0];
  const quiet = (Date.now() / 1000 - busy.last_activity) / 60; // minutes since the last piece came in
  if (["metaDL", "stalledDL"].includes(busy.state) && quiet > 1440) {
    const advice = `Was your PC or your VPN off? Then give it an hour first. To get another copy, ${swapIt.replace("APP", app)}`;
    return { words: `Nobody has sent a piece of this for ${amount(quiet)}. ${advice}`, state: "stuck", percent };
  }
  if (busy.state === "metaDL" && busy.time_active > 600) { // ten minutes is a lot for this
    const advice = "On your PC, look on the VPN page first. Is it on? Then close qBittorrent with File > Exit, and open it again.";
    return { words: `Nobody has answered for ${amount(busy.time_active / 60)}. ${advice}`, state: "stuck", percent };
  }
  if (downloadWords[busy.state]) return { words: downloadWords[busy.state], state: "stuck", percent };
  const longest = Math.max(...going.map((one) => one.eta)); // a few episodes at once? Then the slowest one counts
  return { words: `Downloading, ${percent}%.${timeLeft(longest)}`, state: "downloading", percent };
}

function describeMove(app, lines) {
  const said = [...new Set(lines.flatMap(messagesOf))].join(" "); // twelve episodes can all say the same thing
  if (!said) return { words: "Moving to your library.", state: "waiting" };
  const known = translations.find(([piece]) => said.includes(piece));
  return { words: known ? known[1].replaceAll("APP", app) : `${app} says: ${said}`, state: "stuck" };
}

// Radarr and Sonarr give a list of messages, sometimes with only a title, or one sentence somewhere else.
export function messagesOf(line) {
  const list = line.statusMessages ?? [];
  const messages = list.flatMap((one) => one.messages);
  if (messages.length) return messages;
  if (list.length) return list.map((one) => one.title);
  return line.errorMessage && !oldNews.test(line.errorMessage) ? [line.errorMessage] : [];
}

function percentOf(going) {
  const add = (what) => going.reduce((sum, one) => sum + Math.max(one[what], 0), 0);
  return add("size") ? Math.floor(100 * (1 - add("amount_left") / add("size"))) : 0;
}

// qBittorrent says 100 days when it has no idea.
function timeLeft(seconds) {
  return seconds < 8_640_000 ? ` About ${amount(seconds / 60)} left.` : "";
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
