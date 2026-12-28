// Decides who may talk to the middleman. Gives back a reason to refuse, or null when all is well.

export function refuse(req, names) {
  // 1. Did they call us by our own name? A website that sneaks in uses its own.
  if (!names.includes(req.headers.host)) return "That is not my name";

  // Only looking? Then the other two checks don't matter, because looking never changes anything.
  if (req.method === "GET") return null;

  // 2. Did our own page send this, or somebody else's? With Tailscale, your own page starts with https.
  const { origin, host } = req.headers;
  if (origin && ![`http://${host}`, `https://${host}`].includes(origin)) return "You came from another page";

  // 3. Is it JSON? A form on somebody else's page can't send that.
  if (req.headers["content-type"] !== "application/json") return "Send it as JSON";

  return null;
}
