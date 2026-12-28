// This PC's addresses in your home. A phone needs one of them to find it.
import os from "node:os";

// These networks are inside your PC, so a phone can't reach them. Docker, a VPN and other programs make them.
// Windows makes some too, and those have a * in their name.
const inside = /^br-|default switch|\(nat\)|wsl|docker|vmware|vpn|proton|nordlynx|tun|wireguard|tailscale|virtualbox|bluetooth|loopback|\*/i;
const roomForOne = "255.255.255.255"; // a network this small has only your PC in it. Many VPNs make one like that

export function homeAddresses() {
  const found = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    if (inside.test(name)) continue;
    for (const { family, internal, netmask, address } of list) {
      if (family !== "IPv4" || internal || netmask === roomForOne) continue;
      // 169.254 is what a PC calls itself when nobody gave it an address
      if (!address.startsWith("169.254.")) found.push({ name, address });
    }
  }
  return found;
}
