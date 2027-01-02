// Keeps your keys in the safe that Windows has for everybody who signs in. On your disk it's one file with garbage in it.
// Somebody else on this PC can't read it, and a copy of it is worth nothing on another PC.
import { safeStorage } from "electron";
import { readFile, rename } from "node:fs/promises";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { writeWhole } from "../server/settings.js";

const name = "keys.bin";

export function keysInSafe(folder) {
  return {
    async read() {
      if (!(await safeStorage.isAsyncEncryptionAvailable())) {
        throw new Error("Windows can't keep your keys safe right now. Sign out of Windows, sign in and try again.");
      }
      const file = path.join(folder, name);
      const garbage = await readFile(file).catch((error) => {
        if (error.code !== "ENOENT") throw error;
      });
      if (!garbage) return {}; // the first time
      try {
        return JSON.parse((await unlock(garbage)).result);
      } catch (error) {
        if (isBusy(error)) throw new Error("Windows can't open your keys right now. Restart your PC, then open Couchstack again.");
        console.error(error); // it came from another PC, or from another login. Then you connect your apps again
        await rename(file, `${file}.broken`).catch(console.error); // or the next key you save would take its place
        return {};
      }
    },
    save: async (secrets) => writeWhole(folder, name, await safeStorage.encryptStringAsync(JSON.stringify(secrets))),
  };
}

// The safe can say "try again" for a moment. Your keys are fine then, so that's what we do.
const isBusy = (error) => /temporarily unavailable/i.test(error.message);
async function unlock(garbage) {
  for (let tries = 1; ; tries++) {
    try {
      return await safeStorage.decryptStringAsync(garbage);
    } catch (error) {
      if (!isBusy(error) || tries === 10) throw error;
      await wait(1000);
    }
  }
}
