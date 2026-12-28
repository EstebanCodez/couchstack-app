// Do Radarr, Sonarr and Prowlarr ask for a login?
import { ask, hasNoLogin } from "../apps.js";

export const logins = ["radarr", "sonarr", "prowlarr"].map((type) => ({
  id: `login-${type}`,
  needs: [type],
  name: (stack) => `${stack[type].name}'s login`,

  async look(stack) {
    const app = stack[type];
    if (!(await hasNoLogin(app))) return null;
    // Radarr can leave out its login on this PC only ("Disabled for Localhost"). Then we get in, and your Wi-Fi doesn't.
    const host = await ask(app, `${app.type === "prowlarr" ? "/api/v1" : "/api/v3"}/config/host`).catch(() => ({}));
    if (host.authenticationMethod === "forms" && host.authenticationRequired === "disabledForLocalhost") return null;
    return {
      wrong: `Anyone on your Wi-Fi can open ${app.name}.`,
      why: "It has no login, so they can change everything in it. Your movies still download and play. Do other people use your Wi-Fi? Then do this today.",
      open: app,
      steps: [
        `Press Open ${app.name}. Does a window come up that says Authentication Required? Then you can do it all in there.`,
        "No window? Open Settings > General, and look under Security.",
        "Set Authentication to Forms (Login Page), and Authentication Required to Enabled.",
        "Make up a username and a password, and write them down. Then save. couchstack doesn't need them, because it has a key.",
      ],
    };
  },
}));
