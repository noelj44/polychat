// Verifies database.rules.json against a live Firebase RTDB or the local emulator via REST
// (unauthenticated, exactly like an attacker would).
// Usage:
//   node scripts/test-rules.mjs https://<db-host>                       (live)
//   node scripts/test-rules.mjs http://127.0.0.1:9000 <namespace>        (emulator)
import { randomBytes } from "node:crypto";

const base = (process.argv[2] ?? "").replace(/\/$/, "");
const ns = process.argv[3];
if (!base) {
  console.error("usage: node scripts/test-rules.mjs <database-url> [emulator-namespace]");
  process.exit(2);
}
const q = ns ? `?ns=${ns}` : "";
const url = (path) => `${base}/${path}.json${q}`;

const room = randomBytes(32).toString("hex"); // unguessable throw-away test room
const msgPath = `rooms/${room}/messages`;
const valid = () => ({
  sender: "RulesTest",
  senderId: "rulestest01",
  text: "rules test",
  sourceLang: "de",
  timestamp: { ".sv": "timestamp" },
});

let failed = 0;
async function expect(name, req, expectOk) {
  const res = await fetch(url(req.path), {
    method: req.method ?? "GET",
    headers: req.body ? { "content-type": "application/json" } : undefined,
    body: req.body ? JSON.stringify(req.body) : undefined,
  });
  const text = await res.text();
  const ok = res.ok === expectOk;
  if (!ok) failed++;
  console.log(`${ok ? "✓" : "✗"} ${name} → HTTP ${res.status}${ok ? "" : ` ${text.slice(0, 120)}`}`);
  return { res, text };
}

await expect("root listing denied", { path: "" }, false);
await expect("rooms listing denied", { path: "rooms" }, false);
await expect("room node read denied", { path: `rooms/${room}` }, false);
await expect("non-hash room denied", { path: "rooms/not-a-hash/messages" }, false);
await expect("read messages of a hashed room allowed", { path: msgPath }, true);
await expect("root write denied", { path: "", method: "PATCH", body: { x: 1 } }, false);
await expect("bulk write to messages denied", { path: msgPath, method: "PUT", body: { a: valid() } }, false);

const created = await expect("valid message accepted", { path: msgPath, method: "POST", body: valid() }, true);
const id = created.res.ok ? JSON.parse(created.text).name : "missing";
await expect("overwrite existing message denied", { path: `${msgPath}/${id}`, method: "PUT", body: valid() }, false);
await expect("edit text of existing message denied", { path: `${msgPath}/${id}/text`, method: "PUT", body: "hacked" }, false);
await expect("delete message denied", { path: `${msgPath}/${id}`, method: "DELETE" }, false);

await expect("text > 1500 denied", { path: msgPath, method: "POST", body: { ...valid(), text: "x".repeat(1501) } }, false);
await expect("empty text denied", { path: msgPath, method: "POST", body: { ...valid(), text: "" } }, false);
await expect("sender > 30 denied", { path: msgPath, method: "POST", body: { ...valid(), sender: "y".repeat(31) } }, false);
await expect("missing sourceLang denied", { path: msgPath, method: "POST", body: { ...valid(), sourceLang: undefined } }, false);
await expect("unknown sourceLang denied", { path: msgPath, method: "POST", body: { ...valid(), sourceLang: "xx" } }, false);
await expect("client-forged timestamp denied", { path: msgPath, method: "POST", body: { ...valid(), timestamp: 1 } }, false);
await expect("extra field denied", { path: msgPath, method: "POST", body: { ...valid(), html: "<img onerror=x>" } }, false);
await expect("number as text denied", { path: msgPath, method: "POST", body: { ...valid(), text: 42 } }, false);

console.log(failed ? `\n${failed} rule check(s) FAILED` : "\nAll rule checks passed");
process.exit(failed ? 1 : 0);
