// Your VPN's website gives you a file that Gluetun may refuse. This makes a clean copy, in the right place.
// node stack/clean.js "$HOME\Downloads\YOUR-FILE.conf"
import { lookup } from "node:dns/promises";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { readText, usualFolder } from "../server/settings.js";

const hooks = /^(PreUp|PostUp|PreDown|PostDown)\s*=/i; // these run commands, and a downloaded file shouldn't

export async function clean(text, findNumber) {
  const lines = [];
  for (const full of text.split(/\r?\n/)) {
    const line = full.replace(/#.*/, "").trim(); // without notes, and without spaces around it
    const [name, value] = line.split(/\s*=\s*(.*)/); // cut at the first = only, so value is everything behind it
    if (hooks.test(line)) continue;
    if (name === "Address") {
      const short = value.split(/\s*,\s*/).filter((one) => !one.includes(":")); // the long ones with colons are IPv6
      if (short.length) lines.push(`Address = ${short.join(", ")}`);
    } else if (name === "Endpoint") {
      const [, host, port] = value.match(/^(.*):(\d+)$/);
      lines.push(`Endpoint = ${/[a-z]/i.test(host) ? await findNumber(host) : host}:${port}`);
    } else {
      lines.push(line);
    }
  }
  return lines.join("\n");
}

if (import.meta.main) {
  const from = process.argv[2];
  const text = await readText(path.dirname(from), path.basename(from));
  const findNumber = async (host) => (await lookup(host, { family: 4 })).address;
  const to = path.join(usualFolder, "wg0.conf");
  await mkdir(usualFolder, { recursive: true });
  await writeFile(to, await clean(text, findNumber));
  console.log(`Clean copy saved as ${to}. Delete the first one, it has your key in it.`);
}
