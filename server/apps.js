// The only file that talks to the five apps. Everything else asks this one.

// For each kind of app: how it wants its key, and an address that says "I'm awake" without one.
const apiKey = (key) => ({ "X-Api-Key": key });
const kinds = {
  radarr: { headers: apiKey, awake: "/ping" },
  sonarr: { headers: apiKey, awake: "/ping" },
  prowlarr: { headers: apiKey, awake: "/ping" },
  qbittorrent: { headers: (key) => ({ Authorization: `Bearer ${key}` }), awake: "/api/v2/app/version" },
  jellyfin: { headers: (key) => ({ Authorization: `MediaBrowser Token="${key}"` }), awake: "/System/Info/Public" },
  gluetun: { headers: apiKey }, // the VPN box. It gets its light another way
};

// An error with a sentence people can read. The page shows that sentence.
// what is the same thing in one word, for our own code: closed, slow, key, broken, strange, tip or no.
export class Problem extends Error {
  constructor(sentence, number = 502, what = "no") {
    super(sentence);
    this.number = number;
    this.what = what;
  }
}

// Something broke in our own code? Then the page says this. What it was is in the log, or in PowerShell when you used npm start.
const written = process.versions.electron
  ? "in its log. On your PC, right-click the couchstack icon next to the clock, and click Open log folder. Don't see it? Click the small arrow there first."
  : "in the PowerShell window where you started it.";
export const ourFault = `Something broke inside couchstack, and it's not your fault. Try again. Does it keep doing this? What broke is ${written}`;

// Ask an app something. Gives back its answer, or throws a Problem that says what's wrong.
// send is for JSON. form is for the few questions where qBittorrent wants a form instead.
export async function ask(app, path, { method = "GET", send, form, seconds = 30, extra } = {}) {
  const { headers } = kinds[app.type];
  const { status, text } = await knock(app, path, seconds, {
    method,
    redirect: "manual", // is it sent on to another address? Don't go along. On the way, an Add can turn into a question
    headers: { ...headers(app.key), ...(!form && { "Content-Type": "application/json" }), ...extra },
    body: form ? new URLSearchParams(form) : send && JSON.stringify(send),
  });

  if (status === 401 || status === 403) {
    throw new Problem(`${app.name} says the key is wrong. On your PC, open My apps, and do what it says there.`, 502, "key");
  }
  // 503 means "not now". Jellyfin says it to everybody while it's starting.
  if (status === 503 && !reasons(text)) throw new Problem(`${app.name} is still starting. Give it a minute.`, 502, "slow");
  // Radarr and Sonarr say it when they can't look up a title on the internet. Their own reason is full of names that nobody knows.
  if (status === 503) throw new Problem(`${app.name} can't look up titles right now. Is your internet on? If it is, try again later.`, 502, "broken");
  const sentence = withoutKeys(reasons(text)) || `${app.name} answered with number ${status}.`;
  if (status >= 500) throw new Problem(sentence, 502, "broken"); // something went wrong inside that app
  if (status >= 400) throw new Problem(sentence, 400, isTip(text) ? "tip" : "no");
  if (!text && status < 300) return null; // 300 and up means "go and ask over there"
  try {
    return JSON.parse(text);
  } catch {
    throw new Problem(`${app.name} sent something strange. Is its address right? On your PC, look under My apps.`, 502, "strange");
  }
}

async function knock(app, path, seconds, options) {
  try {
    const reply = await fetch(app.address + path, { ...options, signal: AbortSignal.timeout(seconds * 1000) });
    return { status: reply.status, text: await reply.text() };
  } catch (error) {
    if (error.name === "TimeoutError") {
      throw new Problem(`${app.name} is taking too long. Try again in a minute.`, 504, "slow");
    }
    throw noAnswerFrom(app);
  }
}

export const isOnThisPC = ({ address }) => ["127.0.0.1", "localhost"].includes(new URL(address).hostname);

// qBittorrent has a window that you open. The others start with your PC, and most people never see them.
export function wakeUp(app) {
  if (app.inBox) return "It's in your VPN box, so open Docker Desktop and give it a minute.";
  const pc = isOnThisPC(app) ? "your PC" : "the PC it runs on";
  if (app.type === "qbittorrent") return `Open it on ${pc}. Is it open already? Then it's busy, so give it two minutes.`;
  return `Maybe it's busy, or still starting, so give it two minutes. Still the same? Restart ${pc}, because ${app.name} nearly always starts by itself then.`;
}

export const noAnswerFrom = (app) => new Problem(`${app.name} doesn't answer. ${wakeUp(app)}`, 502, "closed");

// When Radarr or Sonarr says no, it sends a list of reasons. Put them all in one line.
function reasons(text) {
  try {
    const answer = JSON.parse(text);
    if (!Array.isArray(answer)) return answer.message ?? "";
    return answer.map((one) => [one.errorMessage, one.detailedDescription].filter(Boolean).join(". ")).join(" ");
  } catch {
    return "";
  }
}

// Some apps put the whole address in their error, with the key in it. The page never gets to see one.
export const withoutKeys = (text) => text.replace(/(key|token|password)=[^&\s\]]+/gi, "$1=...");

// Any answer below 500 means awake, even "who are you?". No answer in 4 seconds means closed.
export async function isAwake(app) {
  try {
    const reply = await fetch(app.address + kinds[app.type].awake, { signal: AbortSignal.timeout(4000) });
    return reply.status < 500;
  } catch {
    return false;
  }
}

// Not every no means that it didn't work. Radarr also says it when it has a tip for you, or doesn't like some setting.
// Those words come in the language you picked in Radarr, so look at the rest. A tip has isWarning. When it's about which
// download goes first, the name of the box ends in Priority. And when it's about a setting in qBittorrent there's no name
// of a box, but there is a long story.
function isTip(text) {
  try {
    return JSON.parse(text).every(({ isWarning, propertyName, detailedDescription }) =>
      isWarning || /Priority$/.test(propertyName) || (propertyName === "" && detailedDescription));
  } catch {
    return false; // that's no list
  }
}

// Does Radarr, Sonarr or Prowlarr let anybody in? Then it hands out its key here. With a login, it sends you to the
// login page instead (302), or it asks who you are (401). Without redirect: "manual", fetch would follow along to that page.
export async function hasNoLogin(app) {
  const { status, text } = await knock(app, "/initialize.json", 4, { redirect: "manual" });
  if (status === 200 && text.includes("apiKey")) return true;
  if (status === 302 || status === 401) return false;
  throw new Problem(`${app.name} didn't say. Look again in a minute.`, 502, "strange"); // still starting, or something else
}
