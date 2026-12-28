// A new qBittorrent in a container makes up a password and only tells its own log. This gets in, sets yours, and gets a key.
import { execFileSync } from "node:child_process";
import { Problem } from "../server/apps.js";

// firstPassword looks up the one it made up. Only a new one in a container has that.
export async function setUpQbittorrent(app, { name, password }, downloads, firstPassword) {
  let cookie = await signIn(app, name, password);
  const isNew = !cookie && firstPassword;
  if (isNew) cookie = await signIn(app, "admin", firstPassword());
  if (!cookie) throw new Problem("It doesn't take your password. Five wrong ones and it's shut for an hour.", 502, "key");

  let settings = await readSettings(app, cookie);
  const change = isNew || (downloads && settings.save_path !== downloads); // no downloads means: that folder isn't up to us
  if (change) {
    const wanted = { web_ui_username: name, web_ui_password: password, save_path: downloads };
    await send(app, "/app/setPreferences", { cookie, form: { json: JSON.stringify(wanted) } });
    settings = await readSettings(app, cookie); // it says yes even when it ignored you, so look
    if (settings.save_path !== downloads) throw new Problem(`It still saves to ${settings.save_path}.`);
  }

  // A new key kills the old one, and then Radarr and Sonarr are left holding a dead one. So only when there is none.
  app.key = settings.web_ui_api_key;
  if (!app.key) {
    const reply = await send(app, "/app/rotateAPIKey", { cookie });
    if (reply.status === 404) throw new Problem("It's too old to have a key. Update qBittorrent first, to 5.2 or newer.");
    app.key = (await reply.json()).apiKey;
    return "changed";
  }
  return change ? "changed" : "already there";
}

// Gives back a cookie, which is how it remembers you. Or null when it says no.
async function signIn(app, username, password) {
  const reply = await send(app, "/auth/login", { form: { username, password } });
  return reply.ok ? reply.headers.get("set-cookie")?.split(";")[0] : null; // an old one says "Fails.", and that counts as ok
}

async function readSettings(app, cookie) {
  const reply = await fetch(`${app.address}/api/v2/app/preferences`, { headers: { Cookie: cookie } });
  return reply.json();
}

// It wants forms here, no JSON. URLSearchParams makes one.
function send(app, path, { cookie = "", form = {} }) {
  return fetch(`${app.address}/api/v2${path}`, {
    method: "POST",
    headers: { Cookie: cookie },
    body: new URLSearchParams(form),
  });
}

export function passwordFromLog() {
  const log = execFileSync("docker", ["logs", "practice-qbittorrent-1"], { encoding: "utf8", stdio: "pipe" });
  const line = log.split("\n").findLast((one) => one.includes("temporary password")); // the older ones don't work anymore
  return line?.split(": ").at(-1).trim() ?? "";
}
