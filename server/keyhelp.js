// What the page Apps says next to each app, and what you do about it. finder.js finds out how far it got, and this has the words.
import { isOnThisPC, wakeUp } from "./apps.js";

// APP turns into its name, HERE into its address, and THAT PC into the one it's on.
const sentences = {
  found: "Connected.",
  slow: "It's taking too long to answer. Give it a minute, then click Refresh.",
  strange: "Something answers at HERE, but it doesn't look like APP. Restart THAT PC first. If that doesn't help, click Change and fix its address.",
  new: "It's installed, but not set up yet. Open APP in your browser and answer its questions. Then click Refresh.",
  missing: "Not found on this PC.",
};

// What you miss without it. Not much? Then it can wait.
const without = {
  radarr: "Without it, you can't add movies here.",
  sonarr: "Without it, you can't add shows here.",
  prowlarr: "This can wait, but until then Couchstack can't check your search sites.",
  qbittorrent: "This can wait, but until then Couchstack can't show your download progress or check your VPN.",
  jellyfin: "This can wait, but until then there's no Watch in Jellyfin button in your Library.",
};
const aKey = "A key is a long password for programs.";
const signIn = "Sign in here once with your Jellyfin name and password. Couchstack doesn't keep your password.";

// Looking up a key yourself, step by step. That's for when we can't get it for you, like on another PC.
const paste = ["Come back here, click in the box for its key, and press Ctrl+V.", "Click Connect."];
const copyKey = (name) => [
  `Open ${name} in your browser.`,
  "On the left, click Settings, then General.",
  "Scroll down to API Key, and click the first button next to it to copy your key. Don't click the red one, because that replaces your key.",
  ...paste,
];
const toOptions = "In qBittorrent, click Tools at the top, then Options.";
const toKey = "Click WebUI, and look for API Key. If it's not there, update qBittorrent first.";
const byHand = {
  radarr: copyKey("Radarr"),
  sonarr: copyKey("Sonarr"),
  prowlarr: copyKey("Prowlarr"),
  qbittorrent: [
    toOptions,
    toKey,
    "If there are dots in its box, you have a key already, so skip this step. If not, click the round arrow, then Yes.",
    "Click the button left of the round arrow. That copies your key. Copying the dots yourself doesn't work.",
    ...paste,
  ],
  jellyfin: [
    "Open Jellyfin in your browser and sign in.",
    "Click the round picture at the top right, then Dashboard. If it's not there, you need the account that Jellyfin was set up with.",
    "On the left, under Advanced, click API Keys.",
    "Click New API Key. Type any name, like couchstack, and click Create.",
    "Your key is in the list now, one long word. Double-click it, and press Ctrl+C.",
    ...paste,
  ],
};

// qBittorrent on this PC. Its key ends up in its settings file, so there's nothing to copy.
const makeKey = [toOptions, toKey, "Click the round arrow next to it, then Yes.", "Come back here and click Refresh. Couchstack reads the key itself."];
const switchOn = [
  toOptions,
  "Click WebUI, and check the box next to Web User Interface (Remote control) at the top.",
  "If there are no dots in the box next to API Key, click the round arrow, then Yes.",
  "Click OK. If it says the password must be at least 6 characters long, make one up and click OK again.",
  "Come back here and click Refresh.",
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
    if (state === "key" && file?.key === "") return { words: `Found it, but it has no key yet. ${aKey} ${without[type]}`, steps: makeKey };
    if (state === "closed" && file?.isOn === false) {
      return { words: "Its web page is off, and Couchstack needs it to connect. Open qBittorrent and follow these steps.", steps: switchOn };
    }
  }
  if (state === "closed") return { words: `It doesn't answer. ${wakeUp(app)} Then click Refresh.${isOnThisPC(app) ? "" : " If its address changed, click Change."}` };
  if (state !== "key") {
    const pc = isOnThisPC(app) ? "your PC" : "the PC it's on";
    return { words: sentences[state].replaceAll("APP", name).replace("HERE", address).replace("THAT PC", pc) };
  }

  // Did we have a key, and not only from its file? Then somebody made a new one, or removed ours.
  const start = key && key !== file?.key ? "Found it, but it doesn't accept the saved key anymore." : "Found it.";
  if (type === "jellyfin") {
    return { words: `${start} ${signIn} ${without[type]}`, boxes: ["user", "password"] };
  }
  return { words: `${start} To connect, Couchstack needs its key. ${aKey} ${without[type]}`, steps: byHand[type], boxes: ["key"] };
}

// What's behind the quiet button. You need that when an app is on another PC, when it moved, or when you have two of one kind.
// Is there a second way? Then the button offers that one next. Your cursor goes to the first box.
function otherWays(type, state, boxes) {
  const paste = { label: "Paste a key instead", steps: byHand[type], boxes: ["key", "address"] };
  if (type === "jellyfin") paste.words = `Make a key in Jellyfin yourself, and paste it here. ${aKey}`;
  if (state === "key" && !boxes.includes("key")) return [paste];
  const label = state === "missing" ? "It's on another PC" : "Change";
  const words = {
    found: "If its address changed, enter the new one.",
    missing: "Open it in your browser on this PC, and copy the address at the top. It looks like the example in the box.",
  }[state] ?? "Enter its address.";
  if (type !== "jellyfin") return [{ ...paste, label, words: `${words} Then get its key like this.`, boxes: ["address", "key"] }];
  return [{ label, words: `${words} ${signIn}`, steps: [], boxes: ["address", "user", "password"] }, paste];
}

// You filled something in, and it didn't work.
export const refusals = {
  key: "APP is there, but it doesn't know this key. Copy it again.",
  new: "APP is there, but nobody has set it up yet. Open it in your browser first, and answer its questions.",
  slow: "No answer yet. If the address is right, give APP a minute and try again.",
  closed: "No answer there. Make sure APP is open and the address is right.",
  strange: "Something answers there, but it isn't APP. Open APP in your browser, and copy the address from there.",
};
