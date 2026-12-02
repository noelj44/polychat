// Local stand-in for a Web Push service (tests only – never used in production).
// Records every push request; paths starting with /push/gone answer 410 (expired subscription).
// Usage: node scripts/mock-push.mjs <cert.pem> <key.pem> [port]
//   GET  /received → recorded requests (headers + base64 body)    POST /reset → clear
import https from "node:https";
import { readFileSync } from "node:fs";

const [certFile, keyFile, portArg] = process.argv.slice(2);
if (!certFile || !keyFile) {
  console.error("usage: node scripts/mock-push.mjs <cert.pem> <key.pem> [port]");
  process.exit(2);
}
const port = Number(portArg ?? 9998);
const received = [];

const server = https.createServer({ cert: readFileSync(certFile), key: readFileSync(keyFile) }, async (req, res) => {
  if (req.method === "GET" && req.url === "/received") {
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify(received));
  }
  if (req.method === "POST" && req.url === "/reset") {
    received.length = 0;
    res.writeHead(204);
    return res.end();
  }
  const chunks = [];
  for await (const c of req) chunks.push(c);
  received.push({
    path: req.url,
    method: req.method,
    host: req.headers.host,
    headers: req.headers,
    body: Buffer.concat(chunks).toString("base64"),
  });
  const gone = req.url?.startsWith("/push/gone");
  res.writeHead(gone ? 410 : 201);
  res.end();
});

server.listen(port, () => console.log(`mock push service on https://localhost:${port}`));
