// What the page Apps says next to each app, and what you do about it. finder.js finds out how far it got, and this has the words.
import { isOnThisPC, wakeUp } from "./apps.js";

// APP turns into its name, HERE into its address, and THAT PC into the one it's on.
const sentences = {
  found: "Connected.",
  slow: "It takes very long to answer. Give it a minute, then click Look again at the bottom.",
  strange: "Something answers at HERE, but not the way APP does. Restart THAT PC first. Still the same? Then click Change, and fix its address.",
  new: "It's here, but nobody has set it up yet. Open APP in your browser and answer its questions. Then click Look again at the bottom.",
  missing: "I can't find it on this PC. Do you have it? Open it, then click Look again at the bottom. Don't use it? Then skip it.",
};

// What you miss without it. Not much? Then it can wait.
const without = {
  radarr: "Without it, you can't add movies here.",
  sonarr: "Without it, you can't add shows here.",
  prowlarr: "This can wait. Without it, I can't check your search sites.",
  qbittorrent: "This can wait. Without it, you don't see here how far a download is, or if it goes through your VPN.",
  jellyfin: "This can wait. Without it, you don't get a link here when a movie is ready.",
};
const aKey = "That's a long password that lets one program into another.";
const signIn = "Sign in here once with your Jellyfin name and password, and I make a key there: a long password of my own. I don't keep yours.";

// Looking up a key yourself, step by step. That's for when we can't get it for you, like on another PC.
const paste = ["Come back here, click in the box for its key, and press Ctrl+V.", "Click Connect."];
const copyKey = (name) => [
  `Open ${name} in your browser.`,
  "On the left, click Settings, then General.",
  "Scroll down to API Key, and click the first button behind it. That copies your key. Don't click the red one, because that makes a new key and stops the old one.",
  ...paste,
];
const toOptions = "In qBittorrent, click Tools at the top, then Options.";
const toKey = "Click WebUI, and look for API Key. Not there? Then update qBittorrent first, because it's older than 5.2.";
const byHand = {
  radarr: copyKey("Radarr"),
  sonarr: copyKey("Sonarr"),
  prowlarr: copyKey("Prowlarr"),
  qbittorrent: [
    toOptions,
    toKey,
    "Are there dots in its box? Then you have a key already, and a new one would stop it. No dots? Click the round arrow, then Yes.",
    "Click the button left of the round arrow. That copies your key. Copying the dots yourself doesn't work.",
    ...paste,
  ],
  jellyfin: [
    "Open Jellyfin in your browser and sign in.",
    "Click the round picture at the top right, then Dashboard. Not there? Then you need the account that Jellyfin was set up with.",
    "On the left, under Advanced, click API Keys.",
    "Click New API Key. Type any name, like couchstack, and click Create.",
    "Your key is in the list now, one long word. Double-click it, and press Ctrl+C.",
    ...paste,
  ],
};

// qBittorrent on this PC. Its key ends up in its settings file, so there's nothing to copy.
const makeKey = [toOptions, toKey, "Click the round arrow behind it, then Yes.", "Come back here and click Look again. I read the key myself."];
const switchOn = [
  toOptions,
  "Click WebUI, and check the box next to Web User Interface (Remote control) at the top.",
  "No dots in the box behind API Key? Click the round arrow, then Yes.",
  "Click OK. Does it say that the password must be at least 6 characters long? Then make one up, and click OK again.",
  "Come back here and click Look again.",
];

// state is one word for how far we got. file is what its own settings file says, if there is one.
// Gives back a sentence, and sometimes steps and boxes to fill in. ways has the same for whoever wants to do it differently.
export function helpFor(app, state, file) {
  const first = { steps: [], boxes: [], ...firstWay(app, state, file) };
  return { ...first, ways: otherWays(app.type, state, first.boxes) };
}

function firstWay(app, state, file) {
  const { type, name, address, key } = app;
  if (type === "qbittorrent") {
    if (state === "key" && file?.key === "") return { words: `I found it, but it has no key yet. ${aKey} ${without[type]}`, steps: makeKey };
    if (state === "closed" && file?.isOn === false) {
      return { words: "I can't reach it. Is it closed? Open it, then click Look again. Is it open? Then its web page is off, and other programs need that one to talk to it.", steps: switchOn };
    }
  }
  if (state === "closed") return { words: `It doesn't answer. ${wakeUp(app)} After that, click Look again at the bottom. Did its address change? Then click Change, and fill in the new one.` };
  if (state !== "key") {
    const pc = isOnThisPC(app) ? "your PC" : "the PC it's on";
    return { words: sentences[state].replaceAll("APP", name).replace("HERE", address).replace("THAT PC", pc) };
  }

  // Did we have a key, and not only from its file? Then somebody made a new one, or removed ours.
  const start = key && key !== file?.key ? "I found it, but it doesn't take my key anymore." : "I found it.";
  if (type === "jellyfin") {
    return { words: `${start} ${signIn} ${without[type]}`, boxes: ["user", "password"] };
  }
  return { words: `${start} To get in, I need its key. ${aKey} ${without[type]}`, steps: byHand[type], boxes: ["key"] };
}

// What's behind the quiet button. You need that when an app is on another PC, when it moved, or when you have two of one kind.
// Is there a second way? Then the button offers that one next. Your cursor goes to the first box.
function otherWays(type, state, boxes) {
  const paste = { label: "Paste a key instead", steps: byHand[type], boxes: ["key", "address"] };
  if (type === "jellyfin") paste.words = `Make a key in Jellyfin yourself, and paste it here. ${aKey}`;
  if (state === "key" && !boxes.includes("key")) return [paste];
  const label = state === "missing" ? "It's on another PC" : "Change";
  const words = {
    found: "It works, so you can leave this. Did its address change? Then fill in the new one.",
    missing: "First its address. Open it in your browser on this PC, and copy what's at the top. It looks like the example in the box.",
  }[state] ?? "Fill in its address.";
  if (type !== "jellyfin") return [{ ...paste, label, words: `${words} After that, I need its key.`, boxes: ["address", "key"] }];
  return [{ label, words: `${words} ${signIn}`, steps: [], boxes: ["address", "user", "password"] }, paste];
}

// You filled something in, and it didn't work.
export const refusals = {
  key: "APP is there, but it doesn't know this key. Copy it again.",
  new: "APP is there, but nobody has set it up yet. Open it in your browser first, and answer its questions.",
  slow: "No answer yet. Is the address right? Then give APP a minute, and try again.",
  closed: "No answer there. Is APP open, and is the address right?",
  strange: "Something answers there, but it isn't APP. Open APP in your browser, and copy the address from there.",
};
