// The only file that talks to Docker. It can touch the two containers of the VPN box, and no others.
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);
const ours = ["gluetun", "qbittorrent"];
const addressPage = "https://api.ipify.org"; // answers with the address you come from, and nothing else

async function docker(...words) {
  const { stdout } = await run("docker", words, { timeout: 30_000, windowsHide: true });
  return stdout.trim();
}

function check(name) {
  if (!ours.includes(name)) throw new Error(`${name} isn't one of our containers.`);
  return name;
}

export async function startedAt(name) {
  return new Date(await docker("inspect", "-f", "{{.State.StartedAt}}", check(name)));
}

// Did somebody press stop? When Docker itself couldn't start it, there's an error behind the "false".
export async function isStopped(name) {
  return (await docker("inspect", "-f", "{{.State.Running}}{{.State.Error}}", check(name))) === "false";
}

export async function restart(name) {
  await docker("restart", check(name));
}

// The address the world sees when qBittorrent goes outside. Null when nothing gets out.
export async function addressInside() {
  try {
    return await docker("exec", "qbittorrent", "curl", "-s", "-m", "10", addressPage);
  } catch {
    return null;
  }
}

// The same question from this PC, so the two can be compared. This one stays in memory and never goes in a file.
export async function addressHere() {
  try {
    const answer = await fetch(addressPage, { signal: AbortSignal.timeout(10_000) });
    return (await answer.text()).trim(); // some websites put an empty line behind it
  } catch {
    return null;
  }
}
