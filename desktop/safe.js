// Keeps your keys in the safe that Windows has for everybody who signs in. On your disk it's one file with garbage in it.
// Somebody else on this PC can't read it, and a copy of it is worth nothing on another PC.
import { safeStorage } from "electron";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { writeWhole } from "../server/settings.js";

const name = "keys.bin";

export function keysInSafe(folder) {
  return {
    async read() {
      if (!(await safeStorage.isAsyncEncryptionAvailable())) {
        throw new Error("Windows can't keep your keys safe right now. Sign out of Windows, sign in and try again.");
      }
      const garbage = await readFile(path.join(folder, name)).catch((error) => {
        if (error.code !== "ENOENT") throw error;
      });
      if (!garbage) return {}; // the first time
      try {
        return JSON.parse((await safeStorage.decryptStringAsync(garbage)).result);
      } catch (error) {
        console.error(error); // it came from another PC, or from another login. Then you connect your apps again
        return {};
      }
    },
    save: async (secrets) => writeWhole(folder, name, await safeStorage.encryptStringAsync(JSON.stringify(secrets))),
  };
}
