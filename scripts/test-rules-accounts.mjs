// Verifies the account and 1:1 chat rules (usernames, profiles, users, dms) via REST against the
// local emulators, with ID tokens of throw-away accounts from the Auth emulator.
// Usage: node scripts/test-rules-accounts.mjs http://127.0.0.1:9000 <namespace> http://127.0.0.1:9099
import { randomBytes } from "node:crypto";

const base = (process.argv[2] ?? "").replace(/\/$/, "");
const ns = process.argv[3];
const authBase = (process.argv[4] ?? "").replace(/\/$/, "");
if (!base || !ns || !authBase) {
  console.error("usage: node scripts/test-rules-accounts.mjs <database-emulator> <namespace> <auth-emulator>");
  process.exit(2);
}

let failed = 0;
function check(name, ok, detail = "") {
  if (!ok) failed++;
  console.log(`${ok ? "✓" : "✗"} ${name}${ok || !detail ? "" : ` (${detail})`}`);
}

async function account(tag) {
  const res = await fetch(`${authBase}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=test`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: `${tag}-${randomBytes(4).toString("hex")}@example.com`, password: "rules-test-1", returnSecureToken: true }),
  });
  const j = await res.json();
  return { uid: j.localId, token: j.idToken };
}

async function req(who, method, path, body) {
  const params = new URLSearchParams({ ns });
  if (who) params.set("auth", who.token);
  const res = await fetch(`${base}/${path}.json?${params}`, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { ok: res.ok, status: res.status, json: res.ok ? JSON.parse(text) : null, text };
}

async function expect(name, who, method, path, body, expectOk) {
  const r = await req(who, method, path, body);
  check(`${name} → HTTP ${r.status}`, r.ok === expectOk, r.text.slice(0, 120));
  return r;
}

const ts = { ".sv": "timestamp" };
const suffix = randomBytes(3).toString("hex");
const pub = (c) => c.repeat(87);
const profile = (username, extra = {}) => ({ username, name: "Test", lang: "de", pub: pub("A"), ...extra });
const claim = (who, username, extra = {}) => ({ [`usernames/${username}`]: who.uid, [`profiles/${who.uid}`]: profile(username, extra) });

const [A, B, C] = [await account("a"), await account("b"), await account("c")];
const nameA = `alice_${suffix}`;
const nameB = `bob_${suffix}`;

// ---- usernames + profiles ------------------------------------------------------------------
await expect("anonymous claim denied", null, "PATCH", "", claim(A, nameA), false);
await expect("claim without profile denied", A, "PUT", `usernames/${nameA}`, A.uid, false);
await expect("claim for someone else's uid denied", A, "PATCH", "", { [`usernames/${nameA}`]: B.uid, [`profiles/${A.uid}`]: profile(nameA) }, false);
await expect("profile without claim denied", A, "PUT", `profiles/${A.uid}`, profile(nameA), false);
await expect("invalid @name (uppercase) denied", A, "PATCH", "", claim(A, `Alice${suffix}`), false);
await expect("invalid @name (too short) denied", A, "PATCH", "", claim(A, "ab"), false);
await expect("reserved @name denied", A, "PATCH", "", claim(A, "admin"), false);
await expect("profile with bad public key denied", A, "PATCH", "", claim(A, nameA, { pub: "short" }), false);
await expect("profile with unknown field denied", A, "PATCH", "", claim(A, nameA, { admin: true }), false);
await expect("profile with name > 30 denied", A, "PATCH", "", claim(A, nameA, { name: "x".repeat(31) }), false);
await expect("claim + profile accepted", A, "PATCH", "", claim(A, nameA), true);
await expect("same @name for another account denied", B, "PATCH", "", claim(B, nameA), false);
await expect("second account claims its own @name", B, "PATCH", "", claim(B, nameB, { lang: "tr", pub: pub("B") }), true);
await expect("C gets a profile too", C, "PATCH", "", claim(C, `carol_${suffix}`, { pub: pub("C") }), true);

const lookup = await expect("exact @name lookup by signed-in user", C, "GET", `usernames/${nameA}`, undefined, true);
check("lookup returns the uid", lookup.json === A.uid);
await expect("@name lookup anonymous denied", null, "GET", `usernames/${nameA}`, undefined, false);
await expect("listing all @names denied", C, "GET", "usernames", undefined, false);
await expect("profile readable by signed-in user", C, "GET", `profiles/${A.uid}`, undefined, true);
await expect("profile anonymous denied", null, "GET", `profiles/${A.uid}`, undefined, false);
await expect("listing all profiles denied", C, "GET", "profiles", undefined, false);
await expect("editing someone else's profile denied", C, "PUT", `profiles/${A.uid}/name`, "Hacked", false);
await expect("own language change accepted", A, "PUT", `profiles/${A.uid}/lang`, "en", true);
await expect("deleting own profile denied", A, "DELETE", `profiles/${A.uid}`, undefined, false);
await expect("releasing own claim while profile uses it denied", A, "DELETE", `usernames/${nameA}`, undefined, false);
await expect("deleting someone else's claim denied", C, "DELETE", `usernames/${nameA}`, undefined, false);
const nameA2 = `alice2_${suffix}`;
await expect("second claim while keeping the first denied", A, "PATCH", "", {
  [`usernames/${nameA2}`]: A.uid,
  [`profiles/${A.uid}/username`]: nameA2,
}, false);
await expect("@name change (release old + claim new) accepted", A, "PATCH", "", {
  [`usernames/${nameA}`]: null,
  [`usernames/${nameA2}`]: A.uid,
  [`profiles/${A.uid}/username`]: nameA2,
}, true);
check("old @name is free again", (await req(C, "GET", `usernames/${nameA}`)).json === null);

// ---- private user data -------------------------------------------------------------------
const keys = { v: 1, salt: "s".repeat(22), iter: 600000, wrapped: "w".repeat(80) };
await expect("own key backup accepted", A, "PUT", `users/${A.uid}/keys`, keys, true);
await expect("own key backup readable", A, "GET", `users/${A.uid}/keys`, undefined, true);
await expect("someone else's key backup not readable", B, "GET", `users/${A.uid}/keys`, undefined, false);
await expect("writing someone else's key backup denied", B, "PUT", `users/${B.uid === A.uid ? "x" : A.uid}/keys`, keys, false);
await expect("key backup with low iterations denied", A, "PUT", `users/${A.uid}/keys`, { ...keys, iter: 1000 }, false);
await expect("deleting key backup denied", A, "DELETE", `users/${A.uid}/keys`, undefined, false);
await expect("unknown user child denied", A, "PUT", `users/${A.uid}/notes`, "x", false);

// ---- 1:1 chats -----------------------------------------------------------------------------
const dm = [A.uid, B.uid].sort().join("_");
const msg = (who, extra = {}) => ({ sender: "Test", senderId: `dev${who.uid.slice(0, 8)}`, uid: who.uid, text: "hi", sourceLang: "de", timestamp: ts, ...extra });
const send = (who, id, extra = {}) => ({
  [`dms/${dm}/messages/${id}`]: msg(who, extra),
  [`users/${A.uid}/chats/${dm}`]: ts,
  [`users/${B.uid}/chats/${dm}`]: ts,
});
const id1 = "-Nrulesaccountsmsg01";
await expect("member sends message + bumps both chat lists", A, "PATCH", "", send(A, id1), true);
await expect("partner reads the chat", B, "GET", `dms/${dm}/messages`, undefined, true);
await expect("stranger can't read the chat", C, "GET", `dms/${dm}/messages`, undefined, false);
await expect("anonymous can't read the chat", null, "GET", `dms/${dm}/messages`, undefined, false);
await expect("stranger can't write into the chat", C, "PUT", `dms/${dm}/messages/-Nrulesaccountsmsg02`, msg(C), false);
await expect("message under someone else's account denied", B, "PUT", `dms/${dm}/messages/-Nrulesaccountsmsg02`, msg(A), false);
await expect("message without account denied", B, "PUT", `dms/${dm}/messages/-Nrulesaccountsmsg02`, { ...msg(B), uid: undefined }, false);
await expect("editing a message denied", A, "PUT", `dms/${dm}/messages/${id1}/text`, "edited", false);
await expect("listing all chats denied", A, "GET", "dms", undefined, false);
await expect("malformed chat id denied", A, "PUT", `dms/${A.uid}/messages/-Nrulesaccountsmsg03`, msg(A), false);

const reply = { id: id1, senderId: `dev${A.uid.slice(0, 8)}`, uid: A.uid, sender: "Test", text: "hi", sourceLang: "de" };
await expect("reply with the quoted account accepted", B, "PUT", `dms/${dm}/messages/-Nrulesaccountsmsg04`, msg(B, { replyTo: reply }), true);
await expect("reply with a wrong quoted account denied", B, "PUT", `dms/${dm}/messages/-Nrulesaccountsmsg05`, msg(B, { replyTo: { ...reply, uid: B.uid } }), false);
await expect("reply without quoted account denied", B, "PUT", `dms/${dm}/messages/-Nrulesaccountsmsg06`, msg(B, { replyTo: { ...reply, uid: undefined } }), false);

// chat lists
check("partner's chat list shows the chat", typeof (await req(B, "GET", `users/${B.uid}/chats`)).json?.[dm] === "number");
await expect("reading someone else's chat list denied", A, "GET", `users/${B.uid}/chats`, undefined, false);
await expect("partner can't remove the chat from my list", A, "DELETE", `users/${B.uid}/chats/${dm}`, undefined, false);
await expect("stranger can't add a chat to my list", C, "PUT", `users/${B.uid}/chats/${dm}`, ts, false);
await expect("stranger can't add a foreign chat to someone's list", C, "PUT", `users/${B.uid}/chats/${[C.uid, B.uid].sort().join("_")}`, 5, false);
await expect("forged chat-list time denied", A, "PUT", `users/${B.uid}/chats/${dm}`, 1, false);
await expect("removing a chat from my own list accepted", B, "DELETE", `users/${B.uid}/chats/${dm}`, undefined, true);

// push registrations (per account)
const sub = { endpoint: "https://push.example/abc", p256dh: "B".repeat(87), auth: "C".repeat(22), lang: "tr", muted: false, ts };
await expect("own push registration accepted", B, "PUT", `users/${B.uid}/push/devicetest01`, sub, true);
await expect("registering for someone else denied", A, "PUT", `users/${B.uid}/push/devicetest02`, sub, false);
await expect("chat partner can read push registrations (notify)", A, "GET", `users/${B.uid}/push`, undefined, true);
await expect("stranger can't read push registrations", C, "GET", `users/${B.uid}/push`, undefined, false);
await expect("non-https endpoint denied", B, "PUT", `users/${B.uid}/push/devicetest01`, { ...sub, endpoint: "http://x" }, false);

// presence + notified
await expect("presence in the chat accepted", B, "PUT", `dms/${dm}/presence/devicetest01`, ts, true);
await expect("stranger presence denied", C, "PUT", `dms/${dm}/presence/devicetest03`, ts, false);
await expect("notified marker by a member accepted", A, "PUT", `dms/${dm}/notified/${id1}`, ts, true);
await expect("second notified marker denied", A, "PUT", `dms/${dm}/notified/${id1}`, ts, false);
await expect("no push registrations inside a 1:1 chat", A, "PUT", `dms/${dm}/push/devicetest01`, sub, false);

// media
const blobId = randomBytes(16).toString("hex");
await expect("encrypted chunk by a member accepted", A, "PUT", `dms/${dm}/chunks/${blobId}/0`, "x".repeat(64), true);
await expect("chunk by a stranger denied", C, "PUT", `dms/${dm}/chunks/${randomBytes(16).toString("hex")}/0`, "x".repeat(64), false);
await expect("blob commit by a member accepted", A, "PUT", `dms/${dm}/blobs/${blobId}`, { kind: "image", viewOnce: false, n: 1, ts }, true);
await expect("media message accepted", A, "PATCH", "", send(A, "-Nrulesaccountsmsg07", { text: undefined, media: { id: blobId, kind: "image", w: 10, h: 10, viewOnce: false } }), true);
await expect("partner reads the chunk", B, "GET", `dms/${dm}/chunks/${blobId}`, undefined, true);
await expect("stranger can't read the chunk", C, "GET", `dms/${dm}/chunks/${blobId}`, undefined, false);

console.log(failed ? `\n${failed} account rule check(s) FAILED` : "\nAll account rule checks passed");
process.exit(failed ? 1 : 0);
