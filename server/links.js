// Connects two apps. A link is one app remembering where another one lives, and its key.
import { ask, Problem } from "./apps.js";

// The six links. from remembers to. list is where it keeps links like this, form is the kind of form to pick.
export const links = [
  { from: "radarr", to: "qbittorrent", list: "/api/v3/downloadclient", form: "QBittorrent" },
  { from: "sonarr", to: "qbittorrent", list: "/api/v3/downloadclient", form: "QBittorrent" },
  { from: "prowlarr", to: "radarr", list: "/api/v1/applications", form: "Radarr" },
  { from: "prowlarr", to: "sonarr", list: "/api/v1/applications", form: "Sonarr" },
  { from: "radarr", to: "jellyfin", list: "/api/v3/notification", form: "MediaBrowser" },
  { from: "sonarr", to: "jellyfin", list: "/api/v3/notification", form: "MediaBrowser" },
];

// A new link is four moves: ask for a blank form, fill it in, test it, save it.
// Is there one already? Then it stays, unless it's broken. In that case we fill in the old form again.
export async function connect(stack, link) {
  if (!(await whatsWrong(stack, link))) return "already there";
  const from = stack[link.from];
  const answers = answersFor(from, stack[link.to]);

  const old = await findLink(stack, link);
  if (!old) {
    const form = { ...(await findBlankForm(from, link)), name: stack[link.to].name };
    // Every link needs a name of its own. Does your old one have it? For Radarr, "qbittorrent" is the same name.
    const isTaken = (await ask(from, link.list)).some((one) => one.name?.toLowerCase() === form.name.toLowerCase());
    if (isTaken) form.name += ` ${answers.port}`;
    await fillInAndTest(from, link, form, answers);
    // Does Radarr have a tip for you? Then it takes no new link, and it does take a change to one. So save it switched off first.
    const { id } = await ask(from, link.list, { method: "POST", send: { ...form, enable: false } });
    await save(from, link, { ...form, id });
    return "added";
  }

  // Maybe it's only switched off, so first switch it on and try it like that. Then try our key. A link you made by hand can have a name
  // and a password, and with a key those have to go. So does Send Notifications (notify), because Jellyfin can't do that.
  // The address may be the way it is for a good reason, so change that last.
  await fillInAndTest(from, link, old, { updateLibrary: true })
    .catch(() => fillInAndTest(from, link, old, { apiKey: answers.apiKey, username: "", password: "", notify: false }))
    .catch(() => fillInAndTest(from, link, old, answers));
  await save(from, link, old);
  return "changed";
}

// With forceSave, Radarr takes a change also when it has a tip for you.
const save = (from, link, form) => ask(from, `${link.list}/${form.id}?forceSave=true`, { method: "PUT", send: form });

async function fillInAndTest(from, link, form, answers) {
  for (const box of form.fields) {
    if (box.name in answers) box.value = answers[box.name];
  }
  if (answers.apiKey && !form.fields.some((box) => box.name === "apiKey")) {
    throw new Problem(`${from.name} is too old to use that key. Update it first: in ${from.name}, open System > Updates.`);
  }
  // The app's own page switches these on for you. A blank form arrives with them off.
  for (const tick of ticks) {
    if (tick in form) form[tick] = true;
  }
  if (form.syncLevel === "disabled") form.syncLevel = "fullSync"; // Prowlarr's own word for "on"
  await tryIt(from, link, form);
}

const ticks = ["enable", "onDownload", "onUpgrade"];

// Is it only a tip? Then it did get in.
async function tryIt(from, link, form) {
  await ask(from, `${link.list}/test`, { method: "POST", send: form }).catch((problem) => {
    if (problem.what !== "tip") throw problem;
  });
}

// Lets an app try one of its own links. Gives back null when it works, or what's wrong.
export async function whatsWrong(stack, link) {
  const from = stack[link.from];
  const saved = await findLink(stack, link);
  if (!saved) return "They aren't connected yet.";
  if (isOff(saved)) return `The link isn't fully switched on in ${from.name}.`; // the test would pass, and still nothing happens
  try {
    await tryIt(from, link, saved);
    return null;
  } catch (problem) {
    if (problem.what !== "no") throw problem; // it never got as far as trying
    return `${from.name} says: ${problem.message}`;
  }
}

// There can be two. The one that's on is the one that counts.
export async function findLink(stack, link) {
  const sure = (one) => howSure(one, stack, link);
  const saved = (await savedLinks(stack, link)).filter(sure).sort((a, b) => sure(b) - sure(a)); // the surest one goes first
  // One that's off, and only maybe yours? Leave it off. You get a new link then.
  return saved.find((one) => !isOff(one)) ?? saved.find((one) => sure(one) === 2);
}

const savedLinks = async (stack, { from, list, form }) => (await ask(stack[from], list)).filter((one) => one.implementation === form);
// The link to Jellyfin has one more switch, and that one is between the boxes: Update Library.
const isOff = (saved) => ticks.some((tick) => saved[tick] === false) || saved.syncLevel === "disabled" ||
  saved.fields.some((box) => box.name === "updateLibrary" && !box.value);

async function findBlankForm(app, { list, form }) {
  const forms = await ask(app, `${list}/schema`);
  return forms.find((one) => one.implementation === form);
}

// What goes in the boxes. No form has all of these. Prowlarr wants whole addresses, the others want them in pieces.
function answersFor(from, to) {
  const { protocol, hostname, port, pathname } = new URL(seenFrom(to));
  const isHttps = protocol === "https:";
  return {
    host: hostname,
    port: Number(port) || (isHttps ? 443 : 80), // no number in the address? Then it's one of these two
    useSsl: isHttps,
    urlBase: pathname.replace(/\/$/, ""), // for an address like http://localhost:8096/jellyfin
    apiKey: to.key,
    prowlarrUrl: seenFrom(from),
    baseUrl: seenFrom(to),
  };
}

// In containers the apps call each other by another address than you do. On a normal PC there's only one.
const seenFrom = (app) => app.inside ?? app.address;

// Does this link go to your app, or to another one, like the old qBittorrent next to your VPN box, or a second Radarr for 4K?
// 2 is yours: it has the same address. 0 is another one: on one PC you can tell by the door number.
// 1 means maybe: the PC has another name in there. One PC can have more than one, so then you can't tell.
const ownNames = ["localhost", "127.0.0.1"];
function howSure(saved, stack, link) {
  if (link.to === "jellyfin") return 2; // nobody has two of those
  const yours = answersFor(stack[link.from], stack[link.to]);
  const boxes = boxesOf(saved);
  const { host, port } = URL.canParse(boxes.baseUrl) ? answersFor({}, { address: boxes.baseUrl }) : boxes; // Prowlarr keeps it in one piece
  const isSamePC = host?.toLowerCase() === yours.host || [host, yours.host].every((name) => ownNames.includes(name));
  if (!isSamePC) return 1;
  return Number(port) === yours.port ? 2 : 0;
}

// Is there one for another qBittorrent, and is it on? Gives back its name and its address.
export async function otherOne(stack, link) {
  if (link.to !== "qbittorrent") return null; // two Radarrs is fine
  const on = (await savedLinks(stack, link)).filter((one) => !isOff(one));
  const sure = (one) => howSure(one, stack, link);
  const isThere = on.some((one) => sure(one) === 2); // is yours on the list for sure? Then a "maybe" next to it is another one
  // Only maybes? If one of them has your door number, then one on that same PC with another number isn't yours.
  const yours = answersFor(stack[link.from], stack[link.to]);
  const likely = on.map(boxesOf).filter((boxes) => Number(boxes.port) === yours.port).map((boxes) => boxes.host);
  const isNextToYours = ({ host, port }) => likely.includes(host) && Number(port) !== yours.port;
  const other = on.find((one) => sure(one) < (isThere ? 2 : 1) || isNextToYours(boxesOf(one)));
  if (!other) return null;
  const { host, port } = boxesOf(other);
  return { name: other.name, address: `${host}:${port}` };
}

// Is another program for torrents switched on next to it, like Transmission? Then Radarr can hand your downloads to that one.
export async function otherKind(stack, { from, to, list, form }) {
  if (to !== "qbittorrent") return null;
  return (await ask(stack[from], list)).find((one) => one.enable && one.protocol === "torrent" && one.implementation !== form) ?? null;
}

const boxesOf = ({ fields }) => Object.fromEntries(fields.map(({ name, value }) => [name, value]));
