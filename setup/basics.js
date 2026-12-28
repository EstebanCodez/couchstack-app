// The first two things a new app needs: a login and a folder.
import { ask } from "../server/apps.js";

// Without a login, anybody on your Wi-Fi can get the keys of Radarr, Sonarr and Prowlarr.
// Nobody can see if the password is still the same. So always means: fill it in, also when the rest is right already.
export async function setLogin(app, screen, { name, password }, always) {
  const settings = await ask(app, screen);
  const wanted = {
    authenticationMethod: "forms", // a page with a login on it
    authenticationRequired: "enabled", // for everybody, also on this PC
    username: name,
    launchBrowser: false, // or it opens in your browser every time it starts
  };
  if (!always && Object.keys(wanted).every((one) => settings[one] === wanted[one])) return "already there";
  Object.assign(settings, wanted, { password, passwordConfirmation: password });
  await ask(app, screen, { method: "PUT", send: settings });
  return "changed";
}

// Where finished movies or shows go.
export async function addFolder(app, folder) {
  const have = await ask(app, "/api/v3/rootfolder");
  if (have.some((one) => one.path === folder)) return "already there";
  await ask(app, "/api/v3/rootfolder", { method: "POST", send: { path: folder } });
  return "added";
}
