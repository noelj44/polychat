// Local stand-in for the Gemini REST API (tests only – never used in production).
// Usage: node scripts/mock-gemini.mjs [port]   then set GEMINI_API_BASE=http://127.0.0.1:<port>
import http from "node:http";

const port = Number(process.argv[2] ?? 9999);
const calls = [];
// Failure injection for tests: POST /fail-next {"match": "<text part>", "count": n, "mode": "hang"|"503"}
// → the next n requests whose text contains `match` hang (no response) or answer 503 (overloaded).
const failures = [];

const server = http.createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/calls") {
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({ count: calls.length, calls }));
  }
  if (req.method === "POST" && req.url === "/fail-next") {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const { match = "", count = 1, mode = "hang" } = JSON.parse(raw || "{}");
    failures.push({ match: String(match), left: Number(count), mode: String(mode) });
    res.writeHead(204);
    return res.end();
  }
  if (req.method === "POST" && req.url === "/reset") {
    calls.length = 0;
    failures.length = 0;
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
  const failure = failures.find((f) => f.left > 0 && text.includes(f.match));
  if (failure) {
    failure.left--;
    if (failure.mode === "503") {
      res.writeHead(503, { "content-type": "application/json" });
      return res.end(JSON.stringify({ error: { code: 503, message: "This model is currently experiencing high demand.", status: "UNAVAILABLE" } }));
    }
    setTimeout(() => res.destroy(), 30_000); // hang; the client's timeout fires first
    return;
  }
  const code = { German: "de", English: "en", Spanish: "es", Turkish: "tr", French: "fr" }[target] ?? target;
  res.writeHead(200, { "content-type": "application/json" });
  res.end(
    JSON.stringify({
      candidates: [{ content: { parts: [{ text: JSON.stringify({ translation: `[${code}] ${text}` }) }] } }],
    }),
  );
});

server.listen(port, "127.0.0.1", () => console.log(`mock gemini on http://127.0.0.1:${port}`));
