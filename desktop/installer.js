// Gets the setup file of the newest version from GitHub, checks it, and runs it. Only when server/update.js asks.
import { access } from "node:fs/promises";
import { app } from "electron";
import updater from "electron-updater";

const { autoUpdater } = updater;
autoUpdater.autoDownload = false; // you click first
autoUpdater.autoInstallOnAppQuit = false; // and never on the way out. Windows could be shutting down
autoUpdater.allowPrerelease = false; // no test versions. newer.js doesn't look at those either
// startLog() puts everything from console.error in the log, so let it say all of it there.
const note = (words) => console.error(words);
autoUpdater.logger = { info: note, warn: note, error: note };
let file; // the setup file, once it's here

// Not installed, but started with npm run desktop? Then there's nothing to replace.
export const installer = app.isPackaged ? {
  async download(tell) {
    const found = await autoUpdater.checkForUpdates();
    if (!found?.isUpdateAvailable) throw new Error("GitHub has nothing newer to install");
    const listen = ({ percent }) => tell(percent);
    autoUpdater.on("download-progress", listen);
    try {
      [file] = await autoUpdater.downloadUpdate(); // it also checks if the file is whole
    } finally {
      autoUpdater.off("download-progress", listen);
    }
  },
  async restart() {
    await access(file); // did a virus scanner take it away? Then stop here, while the app is still open
    autoUpdater.quitAndInstall(false, true); // false: show the small "Installing" window, so you see that it's busy. After that the app opens again
  },
} : null;

// Something went wrong? Then the download above stops with the same error, and update.js tells the page.
// Without this line, Node would stop the whole app as well.
autoUpdater.on("error", () => {});
