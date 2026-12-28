// An installed app has no PowerShell window, so nobody sees its errors. This puts them in a file as well.
// "Open log folder" in the menu next to the clock takes you there.
import { app } from "electron";
import { appendFileSync, existsSync, renameSync, statSync } from "node:fs";
import path from "node:path";
import { withoutKeys } from "../server/apps.js";

export function startLog() {
  app.setAppLogsPath();
  const file = path.join(app.getPath("logs"), "couchstack.log");

  const toWindow = console.error;
  console.error = (...things) => {
    toWindow(...things);
    const words = things.map((thing) => thing?.stack ?? String(thing)).join(" ");
    try {
      if (existsSync(file) && statSync(file).size > 1_000_000) renameSync(file, `${file}.old`); // so it never fills your disk
      appendFileSync(file, `${new Date().toLocaleString()}  ${withoutKeys(words)}\n`);
    } catch {
      // The disk is full, or a virus scanner has the file. Better to lose a line than the whole app.
    }
  };
  process.on("uncaughtException", (error) => console.error(error));
  process.on("unhandledRejection", (error) => console.error(error));
}
