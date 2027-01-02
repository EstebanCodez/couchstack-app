// The second door, for phones. It's shut until you click "Add a phone", and it shuts again when your last phone is gone.
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import { Problem } from "./apps.js";
import { makeDoor } from "./door.js";
import { refuse } from "./guard.js";
import { homeAddresses } from "./homes.js";

// Any phone in your home can load these, even before you said yes to it. There's nothing secret in them.
const files = [
  "plex-sans.woff2",
  "index.html", "pair.html", "style.css", "icon.svg", "icon.png", "couchstack.webmanifest",
  "page.js", "ask.js", "search.js", "seasons.js", "asked.js", "newer.js", "pair.js", "theme.js",
  "library.html", "library.js", "menu.js", "keep.js", "rex.js", "move.js", "clock.js", "bar.js", "going.js", "run.js",
];
const twoMinutes = 2 * 60 * 1000;
const halfAYear = 180 * 24 * 60 * 60 * 1000;
const isFresh = ({ since }) => Date.now() - new Date(since) < halfAYear; // is its pass still good?

// jobs: what a phone may ask once you said yes to it.
// phones: list has the ones you said yes to, away is your Tailscale address. save writes them down.
// The rest is only for the tests: other addresses, another number for the door, less patience.
export function makePhoneDoor({ jobs, phones, save, homes = homeAddresses, port = 3001, patience = twoMinutes, goodbye = 5000 }) {
  let ticket = null; // the code on your screen right now
  let waiting = null; // the phone that used it, while your PC asks "Allow this phone?"
  let timer;

  const door = makeDoor({
    files,
    home: () => "index.html",
    refuse: check,
    jobs: { ...jobs, "POST /api/pair": pair, "GET /api/pair": amIIn },
  });
  // After this many questions a phone has to connect again. Without it, somebody on your Wi-Fi could ask for thousands
  // of files in one go, never read them, and fill up your memory.
  door.maxRequestsPerSocket = 100;
  door.maxConnections = 50; // or they do the same on a thousand lines. A phone needs six at most

  // Who's knocking? First the guard, the same one as on the main door. Then: did you say yes to this phone?
  function check(req, path) {
    const why = refuse(req, places().map(({ home }) => new URL(home).host));
    if (why) return why;
    const free = path === "/" || path === "/api/pair" || files.includes(path.slice(1));
    if (!free && !isOnList(req)) {
      throw new Problem("This phone isn't paired anymore. On your PC, click Phones, then Add a phone.", 401);
    }
    return null;
  }

  // Every address a phone can find this PC at.
  function places() {
    const number = door.address().port;
    const all = homes().map(({ name, address }) => ({ name, home: `http://${address}:${number}` }));
    if (phones.away) all.push({ name: "Tailscale", home: `https://${phones.away}` });
    return all;
  }

  // Without one there's nothing to scan.
  function checkNetwork() {
    if (!homes().length && !phones.away) throw new Problem("This PC isn't connected to a network. Connect it, then try again.");
  }

  // 1. On the PC, you click "Add a phone".
  async function offer() {
    checkNetwork();
    await open();
    ticket = randomBytes(16).toString("base64url");
    waiting = null;
    giveUpLater();
    return Promise.all(places().map(async ({ name, home }) => {
      const link = `${home}/pair.html#code=${ticket}`;
      return { name, link, picture: await draw(link) };
    }));
  }

  // You closed the page on a phone that's paired already? The same addresses, without a code in them. So these keep working.
  async function reopen() {
    if (!phones.list.length) throw new Problem("No phone is paired yet. Click Add a phone first.");
    checkNetwork();
    await open();
    return Promise.all(places().map(async ({ name, home }) => ({ name, link: home, picture: await draw(home) })));
  }

  // 2. On the phone, you tap "Pair this phone". It hands in the code and gets a pass of its own.
  function pair({ res, body }) {
    if (!ticket || body.code !== ticket) {
      throw new Problem("This code doesn't work anymore. On your PC, click Add a phone, and scan the new one.", 403);
    }
    ticket = null; // it works once
    const pass = randomBytes(32).toString("base64url");
    waiting = printOf(pass);
    giveUpLater();
    res.setHeader("Set-Cookie", `remote=${pass}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${halfAYear / 1000}`);
  }

  // 3. The phone keeps asking: did they click Yes?
  function amIIn({ req }) {
    if (isOnList(req)) return { allowed: true };
    if (waiting && printFrom(req) === waiting) return { allowed: false };
    throw new Problem("Nobody clicked Yes on your PC. Click Add a phone there, and scan the new code.", 401);
  }

  // 4. On the PC, you click Yes or No.
  async function answer({ body }) {
    if (!waiting) throw new Problem("That phone isn't waiting anymore. Add it again.");
    const print = waiting;
    waiting = null;
    if (!body.yes) return;
    // Two with the same name? Then the next one is "Phone 2", or you can't tell which one to remove.
    const name = String(body.name).trim() || "Phone";
    let [mine, number] = [name, 1];
    while (phones.list.some((phone) => phone.name === mine)) mine = `${name} ${++number}`;
    phones.list.push({ name: mine, since: new Date().toISOString(), print });
    await save();
  }

  // Every question from a phone looks here again. So once it's off the list, it's out.
  async function remove({ body }) {
    phones.list = phones.list.filter(({ print }) => print !== body.id);
    door.closeAllConnections(); // hang up on it, also when it's in the middle of a question. Your other phones call again by themselves
    await save();
    shutIfEmpty();
  }

  async function setAway({ body }) {
    const name = String(body.address).trim().toLowerCase().replace(/^https:\/\//, "").replace(/\/.*$/, "");
    if (name && !/^[a-z0-9.-]+\.ts\.net$/.test(name)) throw new Problem("That's not a Tailscale address. It has to end in .ts.net");
    phones.away = name;
    await save();
  }

  function isOnList(req) {
    const print = printFrom(req);
    return phones.list.some((phone) => phone.print === print && isFresh(phone));
  }

  async function open() {
    if (door.listening) return;
    door.listen(port, "0.0.0.0"); // not 127.0.0.1, because your home network has to reach this one
    await once(door, "listening").catch((error) => {
      if (!["EADDRINUSE", "EACCES"].includes(error.code)) throw error;
      throw new Problem(`Phones can't connect, because port ${port} is in use. Restart your PC, then try again.`);
    });
  }

  function shutIfEmpty() {
    if (phones.list.length || ticket || waiting) return;
    door.close(); // nobody new comes in
    door.closeAllConnections(); // and whoever is still talking gets hung up on
  }

  // Nobody scanned it, or nobody clicked Yes? Then forget the code and the phone, and shut the door. Not right away, because the phone
  // asks every two seconds, and it has to hear why.
  function giveUpLater() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      ticket = waiting = null;
      timer = setTimeout(shutIfEmpty, goodbye);
    }, patience);
  }

  // You have phones already? Then the door opens when the app starts. Also for one that's too old, because it has to hear that.
  if (phones.list.length) open().catch((problem) => console.error(problem.message));

  return {
    // What your own page may ask. These go on the main door, so a phone can't get at them.
    jobs: {
      "GET /api/phones": async () => {
        const old = phones.list.filter((phone) => !isFresh(phone)); // half a year is over, so they can't get in anymore
        for (const { print } of old) await remove({ body: { id: print } });
        if (phones.list.length) await open(); // was the door taken when the app started? Then try again, or say so
        return {
          list: phones.list.map(({ name, since, print }) => ({ name, since, id: print })),
          away: phones.away,
          code: ticket !== null,
          waiting: waiting !== null,
        };
      },
      "POST /api/phones/add": offer,
      "POST /api/phones/open": reopen,
      "POST /api/phones/answer": answer,
      "POST /api/phones/remove": remove,
      "POST /api/phones/away": setAway,
    },
    close() {
      clearTimeout(timer);
      door.close();
    },
  };
}

// A pass has a fingerprint that's always the same, and nobody can turn it back into the pass.
// So we only write down the fingerprint. Somebody who steals the list can't do anything with it.
const printOf = (pass) => createHash("sha256").update(pass).digest("hex");

// The phone shows its pass with every question, in a cookie. Other apps on this PC can have cookies in the same line.
function printFrom(req) {
  const mine = (req.headers.cookie ?? "").split("; ").find((one) => one.startsWith("remote="));
  return mine && printOf(mine.slice("remote=".length));
}

// The link as a QR code. Didn't run npm install? Then there's only the link, and you type it into the phone.
async function draw(link) {
  try {
    const { default: QRCode } = await import("qrcode");
    return await QRCode.toDataURL(link, { width: 320 });
  } catch (error) {
    if (error.code !== "ERR_MODULE_NOT_FOUND") throw error;
    return null;
  }
}
