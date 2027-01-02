// Gets the setup file of the newest version from GitHub, checks it, and runs it. Only when server/update.js asks.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { access, statfs } from "node:fs/promises";
import path from "node:path";
import { app } from "electron";
import updater from "electron-updater";

const { autoUpdater } = updater;
autoUpdater.autoDownload = false; // server/update.js says when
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
    return found.updateInfo.version;
  },
  async restart(quietly) {
    await access(file); // did a virus scanner take it away? Then stop here, while the app is still open
    // The old version goes first. Without room for the new one, Windows would stop halfway and leave a broken app.
    for (const place of [file, process.execPath]) {
      const { bavail, bsize } = await statfs(path.dirname(place));
      if (bavail * bsize < 2e9) throw Object.assign(new Error("There's less than 2 GB free, so this isn't a good moment to install"), { code: "ENOSPC" });
    }
    // You clicked? Then you see a small "Installing" window. After that the app opens again.
    if (!quietly) return autoUpdater.quitAndInstall(false, true);

    // Nobody is there to help, so be more careful. Windows can refuse to start a file. Then once() throws, and this app stays open.
    const setup = spawn(file, ["--updated", "/S", "--force-run"], { detached: true, stdio: "ignore" });
    await once(setup, "spawn");
    setup.unref();
    app.quit();
  },
} : null;

// Something went wrong? Then the download above stops with the same error, and update.js tells the page.
// Without this line, Node would stop the whole app as well.
autoUpdater.on("error", () => {});
