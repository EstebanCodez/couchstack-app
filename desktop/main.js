// The Windows app. It starts the middleman, and shows the page in a window of its own.
import { app, BrowserWindow, dialog, Menu, nativeImage, Notification, screen, session, shell, Tray } from "electron";
import { once } from "node:events";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { newest } from "../server/newer.js";
import { start } from "../server/server.js";
import { openSettings, usualFolder } from "../server/settings.js";
import { installer } from "./installer.js";
import { startLog } from "./log.js";
import { keysInSafe } from "./safe.js";

const icon = nativeImage.createFromPath(fileURLToPath(new URL("../public/icon.png", import.meta.url)));
let win; // these four live up here. Inside a function, JavaScript may clean them up, and then the icon is gone
let tray;
let menu;
let note;
let quitting = false;
let asked = false; // did somebody ask for the window?
let shutSince = Date.now(); // and since when has nobody seen it? null while it's open

// Only one copy at a time. Somebody opens it again while it sits next to the clock? Then they want to see the first one.
if (!app.requestSingleInstanceLock()) app.exit();
app.on("second-instance", show);
app.on("before-quit", () => (quitting = true));

// Your spot on the taskbar has a name. It has to be the same as appId in package.json, or a pinned icon gets a twin.
app.setAppUserModelId("io.github.yourname.couchstack");

app.whenReady().then(open).catch((error) => {
  // There's no PowerShell window to read this in, so say it in a box. The rest goes in the log.
  console.error(error);
  const log = path.join(app.getPath("logs"), "couchstack.log");
  dialog.showErrorBox("Couchstack couldn't start", `Restart your PC, then open Couchstack again.\n\nIf it keeps happening, look in ${log}\n\n${error.message}`);
  app.exit(1);
});

async function open() {
  startLog();
  const folder = app.getPath("userData"); // %APPDATA%\couchstack. An update never touches it
  const settings = await openSettings(folder, keysInSafe(folder));
  await takeAlong(settings);

  const server = start({ port: 0, ...settings, installer, isWindowShut, tell, login }); // 0 means: any door that's free
  await once(server, "listening");
  const home = `http://127.0.0.1:${server.address().port}`;

  session.defaultSession.setPermissionRequestHandler((page, what, answer) => answer(false)); // our page never needs your camera or your location
  const [theme] = await session.defaultSession.cookies.get({ name: "theme" }); // see public/theme.js
  win = makeWindow(home, settings.apps, theme?.value === "light" ? "#f3f6f7" : "#070a0c");
  tray = makeTray(home);
  // Did the app update itself? Then nobody asked for a window. The installer adds --updated.
  const byItself = process.argv.includes("--updated") && settings.updates.quietly;
  if (asked || !(process.argv.includes(quietly) || byItself)) show();
}

// You closed it ten minutes ago, or longer. So you're not coming back in a second.
const isWindowShut = () => shutSince !== null && Date.now() - shutSince > 10 * 60_000;

// Something that took minutes is done. So Windows shows a message, with a sound. Are you looking at another window? Then the
// icon in the taskbar lights up too, because Windows can be told to keep messages quiet.
// isQuiet: this one can come at three in the morning, so without the sound. seenOn: where you can see it already. Are you looking at
// that page? Then you don't need a message.
function tell(title, body, { isQuiet = false, seenOn = [] } = {}) {
  if (win?.isFocused() && seenOn.includes(new URL(win.webContents.getURL()).pathname)) return;
  if (win && !win.isFocused()) win.flashFrame(true);
  note = new Notification({ title, body, silent: isQuiet });
  note.on("click", show);
  note.on("failed", (event, why) => console.error("Windows didn't show the message:", why));
  note.show();
}

// While you were building, everything was in .couchstack. The first time, take it along. The old files stay.
async function takeAlong(settings) {
  if (settings.apps.length) return;
  const old = await openSettings(usualFolder);
  if (!old.apps.length) return; // most people never had that folder
  for (const one of old.apps) await settings.save({ ...one, key: old.getSecret(one.key) });
  if (!settings.phones.list.length) Object.assign(settings.phones, old.phones);
  await settings.savePhones();
  Object.assign(settings.seeding, old.seeding);
  await settings.saveSeeding();
}

function makeWindow(home, apps, backgroundColor) {
  const room = screen.getPrimaryDisplay().workAreaSize; // your screen without the taskbar
  const made = new BrowserWindow({
    width: Math.min(1240, room.width), // so it fits on a small laptop too
    height: Math.min(860, room.height),
    show: false,
    paintWhenInitiallyHidden: false, // tell the page that nobody sees it yet, so it doesn't keep asking
    icon,
    backgroundColor, // the same as the page, so you don't see a flash
    autoHideMenuBar: true, // press Alt to see it
  });

  // The X only hides the window. The watcher for the VPN has to keep going.
  made.on("close", (event) => {
    if (quitting) return;
    event.preventDefault();
    made.hide();
  });
  made.on("hide", () => (shutSince = Date.now()));
  made.on("show", () => (shutSince = null));
  made.on("focus", () => made.flashFrame(false)); // you've seen it

  // This window is for our own page. Links to your apps, and the ones in `outside`, open in your own browser. All others do
  // nothing. Is it on this PC? Then it counts as one of your apps, also when it isn't connected yet.
  made.webContents.on("will-navigate", (event) => {
    if (new URL(event.url).origin !== home) event.preventDefault();
  });
  made.webContents.setWindowOpenHandler(({ url }) => {
    const place = placeOf(url);
    const isYours = place.startsWith("http://127.0.0.1:") || apps.some((one) => placeOf(one.address) === place);
    if (isYours || outside.includes(url)) shell.openExternal(url);
    return { action: "deny" };
  });

  // In your browser a right-click gives you a menu with Paste in it. An Electron window has none, so make it.
  made.webContents.on("context-menu", (event, { isEditable, selectionText }) => {
    if (!isEditable && !selectionText) return;
    Menu.buildFromTemplate([{ role: "cut", enabled: isEditable }, { role: "copy" }, { role: "paste", enabled: isEditable }]).popup();
  });

  made.loadURL(home);
  return made;
}

// localhost and 127.0.0.1 are two names for this PC.
const placeOf = (address) => new URL(address).origin.replace("//localhost", "//127.0.0.1");
// The only other places this window sends you to.
const outside = [
  "https://thetvdb.com/", "https://radarr.video/", "https://sonarr.tv/", "https://prowlarr.com/",
  "https://www.qbittorrent.org/", "https://jellyfin.org/", "https://protonvpn.com/download-windows", newest,
  "ms-settings:storagesense", // not a website, but the page in Windows for making room
];

function show() {
  asked = true; // no window yet? Then open() shows it in a moment
  if (win?.webContents.isCrashed()) win.reload(); // the page broke down. Without this you'd get an empty window
  if (win?.isMinimized()) win.restore();
  win?.show();
}

// The icon next to the clock. Windows may hide it behind the small arrow there.
const quietly = "--quietly";

// Starting with Windows. Not installed yet? Then this would start an empty window every morning.
const login = !app.isPackaged ? null : {
  isOn: () => app.getLoginItemSettings().executableWillLaunchAtLogin,
  isBlocked: () => app.getLoginItemSettings().launchItems.some((one) => !one.enabled), // somebody switched it off in Windows itself
  turn(isOn) {
    app.setLoginItemSettings({ openAtLogin: isOn, args: [quietly] });
    if (menu) menu.getMenuItemById("login").checked = isOn; // you can do it on the page too
  },
};

function makeTray(home) {
  const made = new Tray(icon.resize({ width: 32 }));
  made.setToolTip("Couchstack");
  made.on("click", show);
  menu = Menu.buildFromTemplate([
    { label: "Open", click: show },
    { label: "Setup", click: () => win.loadURL(`${home}/checkup.html`).then(show) },
    { label: "Phones", click: () => win.loadURL(`${home}/phones.html`).then(show) },
    { type: "separator" },
    {
      id: "login",
      label: "Start with Windows",
      type: "checkbox",
      enabled: Boolean(login),
      checked: Boolean(login) && login.isOn(),
      click: (item) => login.turn(item.checked),
    },
    { label: "Open log folder", click: () => shell.openPath(app.getPath("logs")) },
    { type: "separator" },
    { label: "Quit", click: () => app.quit() },
  ]);
  made.setContextMenu(menu);
  return made;
}
