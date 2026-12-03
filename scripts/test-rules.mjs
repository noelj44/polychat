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

// ---- replies (quote must match the referenced message) -------------------
const orig = valid();
const reply = (over = {}) => ({
  ...valid(),
  text: "rules reply",
  replyTo: { id, senderId: orig.senderId, sender: orig.sender, text: "rules", sourceLang: orig.sourceLang, ...over },
});
await expect("reply with matching quote accepted", { path: msgPath, method: "POST", body: reply() }, true);
await expect("reply quoting the full text accepted", { path: msgPath, method: "POST", body: reply({ text: "rules test" }) }, true);
await expect("reply to unknown message denied", { path: msgPath, method: "POST", body: reply({ id: "-Nunknownmessage0001" }) }, false);
await expect("forged quote text denied", { path: msgPath, method: "POST", body: reply({ text: "I never said this" }) }, false);
await expect("forged quote sender denied", { path: msgPath, method: "POST", body: reply({ sender: "Someone" }) }, false);
await expect("forged quote senderId denied", { path: msgPath, method: "POST", body: reply({ senderId: "otherdevice01" }) }, false);
await expect("wrong quote language denied", { path: msgPath, method: "POST", body: reply({ sourceLang: "tr" }) }, false);
await expect("extra quote field denied", { path: msgPath, method: "POST", body: reply({ html: "<b>x</b>" }) }, false);
await expect("incomplete quote denied", { path: msgPath, method: "POST", body: { ...valid(), replyTo: { id } } }, false);
await expect("empty quote text denied", { path: msgPath, method: "POST", body: reply({ text: "" }) }, false);

// ---- push subscriptions -------------------------------------------------
const pushPath = `rooms/${room}/push/rulesdevice01`;
const sub = () => ({
  endpoint: "https://fcm.googleapis.com/fcm/send/abc123",
  p256dh: "B".repeat(87),
  auth: "a".repeat(22),
  lang: "tr",
  muted: false,
  ts: { ".sv": "timestamp" },
});
await expect("valid push subscription accepted", { path: pushPath, method: "PUT", body: sub() }, true);
await expect("push subscriptions of a room readable", { path: `rooms/${room}/push` }, true);
await expect("push update (mute) accepted", { path: pushPath, method: "PUT", body: { ...sub(), muted: true } }, true);
await expect("non-https endpoint denied", { path: pushPath, method: "PUT", body: { ...sub(), endpoint: "http://10.0.0.1/x" } }, false);
await expect("javascript: endpoint denied", { path: pushPath, method: "PUT", body: { ...sub(), endpoint: "javascript:alert(1)" } }, false);
await expect("oversized endpoint denied", { path: pushPath, method: "PUT", body: { ...sub(), endpoint: `https://fcm.googleapis.com/${"x".repeat(1000)}` } }, false);
await expect("malformed p256dh denied", { path: pushPath, method: "PUT", body: { ...sub(), p256dh: "<script>" } }, false);
await expect("unknown push lang denied", { path: pushPath, method: "PUT", body: { ...sub(), lang: "xx" } }, false);
await expect("non-boolean muted denied", { path: pushPath, method: "PUT", body: { ...sub(), muted: "no" } }, false);
await expect("forged push ts denied", { path: pushPath, method: "PUT", body: { ...sub(), ts: 1 } }, false);
await expect("extra push field denied", { path: pushPath, method: "PUT", body: { ...sub(), name: "x" } }, false);
await expect("bad device id denied", { path: `rooms/${room}/push/x`, method: "PUT", body: sub() }, false);
await expect("push in non-hash room denied", { path: "rooms/not-a-hash/push/rulesdevice01", method: "PUT", body: sub() }, false);
await expect("bulk write to push denied", { path: `rooms/${room}/push`, method: "PUT", body: { rulesdevice02: sub() } }, false);
await expect("push subscription removable (leave room)", { path: pushPath, method: "DELETE" }, true);

// ---- presence ------------------------------------------------------------
const presPath = `rooms/${room}/presence/rulesdevice01`;
await expect("presence with server time accepted", { path: presPath, method: "PUT", body: { ".sv": "timestamp" } }, true);
await expect("presence readable", { path: `rooms/${room}/presence` }, true);
await expect("forged presence time denied", { path: presPath, method: "PUT", body: 9999999999999 }, false);
await expect("presence object denied", { path: presPath, method: "PUT", body: { a: 1 } }, false);
await expect("presence removable", { path: presPath, method: "DELETE" }, true);

// ---- notified markers (one notification round per message) --------------
await expect("notified marker for existing message accepted", { path: `rooms/${room}/notified/${id}`, method: "PUT", body: { ".sv": "timestamp" } }, true);
await expect("second notified marker denied (dedupe)", { path: `rooms/${room}/notified/${id}`, method: "PUT", body: { ".sv": "timestamp" } }, false);
await expect("notified marker delete denied", { path: `rooms/${room}/notified/${id}`, method: "DELETE" }, false);
await expect("notified marker for unknown message denied", { path: `rooms/${room}/notified/-Nunknownmessage0001`, method: "PUT", body: { ".sv": "timestamp" } }, false);
await expect("notified markers not readable", { path: `rooms/${room}/notified` }, false);
await expect("other room children denied", { path: `rooms/${room}/whatever`, method: "PUT", body: { a: 1 } }, false);

console.log(failed ? `\n${failed} rule check(s) FAILED` : "\nAll rule checks passed");
process.exit(failed ? 1 : 0);
