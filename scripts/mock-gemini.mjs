// Local stand-in for the Gemini REST API (tests only – never used in production).
// Usage: node scripts/mock-gemini.mjs [port]   then set GEMINI_API_BASE=http://127.0.0.1:<port>
import http from "node:http";

const port = Number(process.argv[2] ?? 9999);
const calls = [];

const server = http.createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/calls") {
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({ count: calls.length, calls }));
  }
  if (req.method === "POST" && req.url === "/reset") {
    calls.length = 0;
    res.writeHead(204);
    return res.end();
  }
  const m = req.url?.match(/^\/v1beta\/models\/([^:]+):generateContent$/);
  if (req.method !== "POST" || !m) {
    res.writeHead(404);
    return res.end();
  }
  let body = "";
  for await (const chunk of req) body += chunk;
  const json = JSON.parse(body);
  const system = json.systemInstruction?.parts?.[0]?.text ?? "";
  const target = system.match(/ (?:in)?to ([A-Za-z ()]+?)\./)?.[1] ?? "?";
  const text = json.contents?.[0]?.parts?.[0]?.text ?? "";
  calls.push({ model: decodeURIComponent(m[1]), target, text, hasKey: Boolean(req.headers["x-goog-api-key"]) });
  const code = { German: "de", English: "en", Spanish: "es", Turkish: "tr", French: "fr" }[target] ?? target;
  res.writeHead(200, { "content-type": "application/json" });
  res.end(
    JSON.stringify({
      candidates: [{ content: { parts: [{ text: JSON.stringify({ translation: `[${code}] ${text}` }) }] } }],
    }),
  );
});

server.listen(port, "127.0.0.1", () => console.log(`mock gemini on http://127.0.0.1:${port}`));
