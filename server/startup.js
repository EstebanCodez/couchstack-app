// Does Couchstack start when your PC does? Only the installed app can, so in your own browser there's nothing to choose.
// A lot happens once a minute, like giving qBittorrent your VPN's new port. Is Couchstack closed? Then nobody does that.
// So once you have apps, this switches it on. It does that one time. After that it's yours.

// login: what Windows knows about it. It comes from desktop/main.js. first is what's in first.json.
export function makeStartup({ login, stack, first, save, tell = () => {} }) {
  // isNews: you had your apps already, and now there's something new on your PC. So then you hear it.
  async function turnOn(isNews) {
    if (!login || first.startsUp || !stack.list.length) return;
    first.startsUp = true;
    try {
      await save();
    } catch (error) {
      first.startsUp = false; // or it would come back on every time, also when you don't want it
      throw error;
    }
    if (login.isOn() || login.isBlocked()) return; // you chose already, here or in Windows
    login.turn(true);
    if (isNews) tell("Couchstack starts with your PC now", "So your downloads go on after a restart. You can change that under About.");
  }

  const state = () => ({ canChoose: Boolean(login), isOn: Boolean(login?.isOn()) });
  return {
    turnOn,
    "GET /api/startup": state,
    "POST /api/startup": ({ body }) => {
      login?.turn(Boolean(body.isOn));
      return state();
    },
  };
}
