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

// ---- media (end-to-end encrypted photos, stored in chunks) ---------------
const hex32 = () => randomBytes(16).toString("hex");
const chunkStr = (len = 2000) => `${"A".repeat(16)}.${"B".repeat(len)}`;
const chunkPath = (b, i) => `rooms/${room}/chunks/${b}/${i}`;
const blobPath = (b) => `rooms/${room}/blobs/${b}`;
const meta = (over = {}) => ({ kind: "image", viewOnce: false, n: 1, ts: { ".sv": "timestamp" }, ...over });
const mediaMsg = (b, over = {}) => ({
  sender: "RulesTest",
  senderId: "rulestest01",
  sourceLang: "de",
  timestamp: { ".sv": "timestamp" },
  media: { id: b, kind: "image", w: 1200, h: 900, viewOnce: false, ...over },
});

const photo = hex32();
await expect("blob meta without chunk 0 denied", { path: blobPath(photo), method: "PUT", body: meta() }, false);
await expect("chunk upload accepted", { path: chunkPath(photo, 0), method: "PUT", body: chunkStr() }, true);
await expect("chunk overwrite denied", { path: chunkPath(photo, 0), method: "PUT", body: chunkStr() }, false);
await expect("chunk index 16 denied", { path: chunkPath(photo, 16), method: "PUT", body: chunkStr() }, false);
await expect("non-numeric chunk index denied", { path: chunkPath(photo, "x"), method: "PUT", body: chunkStr() }, false);
await expect("oversized chunk denied", { path: chunkPath(photo, 1), method: "PUT", body: "A".repeat(700_001) }, false);
await expect("non-string chunk denied", { path: chunkPath(photo, 1), method: "PUT", body: { a: 1 } }, false);
await expect("chunk with bad blob id denied", { path: chunkPath("nothex", 0), method: "PUT", body: chunkStr() }, false);
await expect("unknown media kind denied", { path: blobPath(photo), method: "PUT", body: meta({ kind: "exe" }) }, false);
await expect("chunk count 0 denied", { path: blobPath(photo), method: "PUT", body: meta({ n: 0 }) }, false);
await expect("chunk count 17 denied", { path: blobPath(photo), method: "PUT", body: meta({ n: 17 }) }, false);
await expect("fractional chunk count denied", { path: blobPath(photo), method: "PUT", body: meta({ n: 1.5 }) }, false);
await expect("forged blob ts denied", { path: blobPath(photo), method: "PUT", body: meta({ ts: 1 }) }, false);
await expect("extra blob field denied", { path: blobPath(photo), method: "PUT", body: meta({ name: "x" }) }, false);
await expect("blob meta accepted", { path: blobPath(photo), method: "PUT", body: meta() }, true);
await expect("blob meta overwrite denied", { path: blobPath(photo), method: "PUT", body: meta({ n: 2 }) }, false);
await expect("chunk added after commit denied", { path: chunkPath(photo, 1), method: "PUT", body: chunkStr() }, false);
await expect("normal photo: blob delete denied", { path: blobPath(photo), method: "DELETE" }, false);
await expect("normal photo: chunk delete denied", { path: `rooms/${room}/chunks/${photo}`, method: "DELETE" }, false);
await expect("blobs and chunks readable", { path: chunkPath(photo, 0) }, true);

await expect("photo message accepted", { path: msgPath, method: "POST", body: mediaMsg(photo) }, true);
await expect("photo message with unknown blob denied", { path: msgPath, method: "POST", body: mediaMsg(hex32()) }, false);
await expect("media kind mismatch denied", { path: msgPath, method: "POST", body: mediaMsg(photo, { kind: "video" }) }, false);
await expect("view-once flag mismatch denied", { path: msgPath, method: "POST", body: mediaMsg(photo, { viewOnce: true }) }, false);
await expect("text + media in one message denied", { path: msgPath, method: "POST", body: { ...mediaMsg(photo), text: "x" } }, false);
await expect("message without text and media denied", { path: msgPath, method: "POST", body: { ...valid(), text: undefined } }, false);
await expect("absurd media size denied", { path: msgPath, method: "POST", body: mediaMsg(photo, { w: 99999 }) }, false);
await expect("extra media field denied", { path: msgPath, method: "POST", body: mediaMsg(photo, { url: "https://evil.example/x.jpg" }) }, false);
await expect("gallery photo accepted", { path: msgPath, method: "POST", body: mediaMsg(photo, { gallery: true }) }, true);
await expect("gallery flag false denied (omit instead)", { path: msgPath, method: "POST", body: mediaMsg(photo, { gallery: false }) }, false);
await expect("non-boolean gallery flag denied", { path: msgPath, method: "POST", body: mediaMsg(photo, { gallery: "yes" }) }, false);

// An aborted upload (chunks, no metadata yet) can be cleaned up.
const aborted = hex32();
await expect("chunk of an aborted upload accepted", { path: chunkPath(aborted, 0), method: "PUT", body: chunkStr() }, true);
await expect("aborted upload cleaned up", { path: `rooms/${room}/chunks/${aborted}`, method: "DELETE" }, true);

// Videos: same storage, plus a duration (max. 30 s, small tolerance); always view once.
const clip = hex32();
await expect("video chunks accepted", { path: chunkPath(clip, 0), method: "PUT", body: chunkStr() }, true);
await expect("second video chunk accepted", { path: chunkPath(clip, 1), method: "PUT", body: chunkStr() }, true);
await expect("video saved in chat denied (videos are view once only)", { path: blobPath(clip), method: "PUT", body: meta({ kind: "video", n: 2 }) }, false);
await expect("view-once video blob meta accepted", { path: blobPath(clip), method: "PUT", body: meta({ kind: "video", n: 2, viewOnce: true }) }, true);
const videoMsg = (over = {}) => mediaMsg(clip, { kind: "video", dur: 12.4, viewOnce: true, ...over });
await expect("video message accepted", { path: msgPath, method: "POST", body: videoMsg() }, true);
await expect("mirrored front-camera video accepted", { path: msgPath, method: "POST", body: videoMsg({ mirror: true }) }, true);
await expect("non-boolean mirror flag denied", { path: msgPath, method: "POST", body: videoMsg({ mirror: "yes" }) }, false);
await expect("gallery video accepted", { path: msgPath, method: "POST", body: videoMsg({ gallery: true }) }, true);
await expect("mirror flag on a photo denied", { path: msgPath, method: "POST", body: mediaMsg(photo, { mirror: true }) }, false);
await expect("video claimed as saved denied", { path: msgPath, method: "POST", body: videoMsg({ viewOnce: false }) }, false);
await expect("video without duration denied", { path: msgPath, method: "POST", body: videoMsg({ dur: undefined }) }, false);
await expect("video longer than 31 s denied", { path: msgPath, method: "POST", body: videoMsg({ dur: 45 }) }, false);
await expect("video with zero duration denied", { path: msgPath, method: "POST", body: videoMsg({ dur: 0 }) }, false);
await expect("photo with a duration denied", { path: msgPath, method: "POST", body: mediaMsg(photo, { dur: 3 }) }, false);
await expect("video claimed as photo denied", { path: msgPath, method: "POST", body: mediaMsg(clip, { viewOnce: true }) }, false);

// Replies to a photo carry the kind instead of a text quote.
const photoMsgs = await (await fetch(url(msgPath))).json();
const photoMsgId = Object.entries(photoMsgs).find(([, m]) => m.media?.id === photo)?.[0] ?? "missing";
const mediaReply = (over = {}) => ({ ...valid(), text: "nice", replyTo: { id: photoMsgId, senderId: "rulestest01", sender: "RulesTest", sourceLang: "de", kind: "image", ...over } });
await expect("reply to a photo accepted", { path: msgPath, method: "POST", body: mediaReply() }, true);
await expect("reply to a photo with invented text denied", { path: msgPath, method: "POST", body: mediaReply({ text: "fake quote" }) }, false);
await expect("reply to a photo without kind denied", { path: msgPath, method: "POST", body: mediaReply({ kind: undefined }) }, false);
await expect("reply to a photo with wrong kind denied", { path: msgPath, method: "POST", body: mediaReply({ kind: "video" }) }, false);
await expect("reply to a text claiming a photo denied", { path: msgPath, method: "POST", body: reply({ kind: "image" }) }, false);
await expect("photo replying to a text accepted", {
  path: msgPath,
  method: "POST",
  body: { ...mediaMsg(photo), replyTo: { id, senderId: orig.senderId, sender: orig.sender, text: "rules", sourceLang: orig.sourceLang } },
}, true);

// View-once: opening deletes the ciphertext and leaves an "opened" marker (one atomic update).
const once = hex32();
await expect("view-once chunk accepted", { path: chunkPath(once, 0), method: "PUT", body: chunkStr() }, true);
await expect("view-once blob accepted", { path: blobPath(once), method: "PUT", body: meta({ viewOnce: true }) }, true);
await expect("view-once message accepted", { path: msgPath, method: "POST", body: mediaMsg(once, { viewOnce: true }) }, true);
await expect("opened marker for a normal photo denied", { path: `rooms/${room}/views/${photo}`, method: "PUT", body: { by: "rulestest01", at: { ".sv": "timestamp" } } }, false);
await expect("forged opened time denied", {
  path: `rooms/${room}`,
  method: "PATCH",
  body: { [`chunks/${once}`]: null, [`blobs/${once}`]: null, [`views/${once}`]: { by: "rulestest02", at: 1 } },
}, false);
await expect("view-once consumed (delete + opened marker)", {
  path: `rooms/${room}`,
  method: "PATCH",
  body: { [`chunks/${once}`]: null, [`blobs/${once}`]: null, [`views/${once}`]: { by: "rulestest02", at: { ".sv": "timestamp" } } },
}, true);
await expect("view-once ciphertext gone", { path: chunkPath(once, 0) }, true);
const goneChunk = await (await fetch(url(chunkPath(once, 0)))).json();
if (goneChunk !== null) failed++;
console.log(`${goneChunk === null ? "✓" : "✗"} view-once chunk is null after opening`);
await expect("opened marker readable", { path: `rooms/${room}/views` }, true);
await expect("opened marker cannot be overwritten", { path: `rooms/${room}/views/${once}`, method: "PUT", body: { by: "rulestest03", at: { ".sv": "timestamp" } } }, false);
await expect("re-upload into an opened view-once slot denied", { path: chunkPath(once, 0), method: "PUT", body: chunkStr() }, false);
await expect("message for a consumed view-once photo denied (blob meta gone)", { path: msgPath, method: "POST", body: mediaMsg(once, { viewOnce: true }) }, false);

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
