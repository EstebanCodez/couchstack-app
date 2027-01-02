// Clicks through Jellyfin's welcome screens for you, then makes two libraries and a key.
import { Problem, ask } from "../server/apps.js";
import { lookNow } from "../server/jellyfin.js";
import { until } from "../server/wait.js";

// Without a key you have to say who's calling.
const caller = { Authorization: 'MediaBrowser Client="wiring", Device="PC", DeviceId="wiring-1", Version="1"' };
const keyName = "Couchstack";

// who has a name and a password. movies and tv are the two folders to look in.
export async function setUpJellyfin(app, who, { movies, tv }) {
  const done = [await welcome(app, who)];

  // Signing in gives a pass that works like a key. We use it to make a real one.
  app.key = await signIn(app, who);
  done.push(await addLibrary(app, { name: "Movies", kind: "movies", folder: movies }));
  done.push(await addLibrary(app, { name: "Shows", kind: "tvshows", folder: tv }));
  const old = await findKey(app);
  app.key = old ?? (await makeKey(app));
  if (!old) done.push("added");
  return done.every((one) => one === "already there") ? "already there" : "changed";
}

// Signs in with your name and password, gets our key, and signs out again. Nobody keeps your password.
export async function getKey(app, who) {
  const pass = await signIn(app, who).catch((problem) =>
    refuse(problem, "Jellyfin doesn't know that name and password. Use the ones you sign in with there."));
  const inside = { ...app, key: pass };
  try {
    return (await findKey(inside)) ?? (await makeKey(inside));
  } catch (problem) {
    refuse(problem, "That account can't make keys. Use the one that Jellyfin was set up with. Did somebody else do that? Ask them to sign in here once.");
  } finally {
    await ask(inside, "/Sessions/Logout", { method: "POST" }).catch(() => {}); // from now on, that pass opens nothing
  }
}

// A wrong password, or an account that may not make keys: ask() calls both of them "key". So this says which one it was.
function refuse(problem, sentence) {
  throw problem.what === "key" ? new Problem(sentence, 400) : problem;
}

async function welcome(app, who) {
  const info = await ask(app, "/System/Info/Public", { extra: caller });
  if (info.ProductName !== "Jellyfin Server") throw new Problem("Another program is where Jellyfin should be. Emby uses the same number, for example. Close that program, then try again.");
  if (info.StartupWizardCompleted) return "already there";
  const post = (path, send) => ask(app, path, { method: "POST", send, extra: caller });

  await post("/Startup/Configuration", {
    ServerName: "Couchstack",
    UICulture: "en-US",
    MetadataCountryCode: "US",
    PreferredMetadataLanguage: "en",
  });
  // Did it stop halfway last time? Then your user can sign in already, and Jellyfin won't make the same one twice.
  const isThere = await signIn(app, who).then(() => true, () => false);
  if (!isThere) {
    await ask(app, "/Startup/User", { extra: caller }); // looks useless, but this makes the user that the next line fills in
    await post("/Startup/User", { Name: who.name, Password: who.password });
  }
  await post("/Startup/RemoteAccess", { EnableRemoteAccess: true });
  await post("/Startup/Complete");
  return "changed";
}

async function signIn(app, { name, password }) {
  const send = { Username: name, Pw: password };
  const answer = await ask(app, "/Users/AuthenticateByName", { method: "POST", send, extra: caller });
  return answer.AccessToken;
}

async function addLibrary(app, { name, kind, folder }) {
  const have = await ask(app, "/Library/VirtualFolders");
  const isThere = have.some((one) => one.Locations.includes(folder));
  if (!isThere) { // twice gives you Movies2, without a word
    const address = `/Library/VirtualFolders?name=${name}&collectionType=${kind}&paths=${encodeURIComponent(folder)}&refreshLibrary=false`;
    await ask(app, address, { method: "POST", send: { LibraryOptions: { EnableRealtimeMonitor: true } } });
  }

  // Jellyfin skips a folder that's empty, and doesn't tell you. Is there something in it by now? Then it has to look again.
  const isSeen = async () => (await ask(app, "/Library/PhysicalPaths")).includes(folder);
  if (await isSeen()) return isThere ? "already there" : "added";
  await lookNow(app);
  if (await until(isSeen, 10)) return "changed";
  throw new Problem(`Jellyfin skipped ${folder}, because it's empty. Put a .ready file in it.`, 502, "slow"); // or it was too busy to look, so the big button tries again
}

async function findKey(app) {
  const { Items } = await ask(app, "/Auth/Keys");
  return Items.find((one) => one.AppName === keyName)?.AccessToken;
}

async function makeKey(app) {
  await ask(app, `/Auth/Keys?app=${keyName}`, { method: "POST" });
  return findKey(app);
}
