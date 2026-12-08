// End-to-end test for accounts and 1:1 chats: sign-up, unique @names, chat list, 1:1 chat with
// translation, end-to-end encrypted photo (ECDH), profile link, second device (key restored from
// the password-encrypted backup), notification deep link, push via the sender's ID token,
// sign-out and password reset.
// Needs: RTDB emulator :9000, Auth emulator :9099, mock Gemini :9999, mock push :9998 and the
// app built/started with NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 (see README → Tests).
// Usage: NODE_EXTRA_CA_CERTS=<cert.pem> node scripts/test-accounts.mjs [base-url] [screenshot-dir]
import { createECDH, randomBytes } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium, devices } = require("playwright");
const ece = require("http_ece");

const base = (process.argv[2] ?? "http://localhost:3000").replace(/\/$/, "");
const shots = process.argv[3] ?? "";
if (shots) await mkdir(shots, { recursive: true });
const DB = "http://127.0.0.1:9000";
const NS = "demo-polyglot-default-rtdb";
const AUTH = "http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1";
const PUSH = "https://localhost:9998";
const run = randomBytes(3).toString("hex");
const PASSWORD = "secret-pass-1";

let failed = 0;
function check(name, ok, info = "") {
  if (!ok) failed++;
  console.log(`${ok ? "✓" : "✗"} ${name}${info ? ` (${info})` : ""}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, timeout = 10_000) {
  const end = Date.now() + timeout;
  for (;;) {
    const v = await fn().catch(() => false);
    if (v || Date.now() > end) return v;
    await sleep(150);
  }
}
// Emulator admin read (bypasses rules) – only to inspect what the app stored.
const dbAdmin = async (path) => (await fetch(`${DB}/${path}.json?ns=${NS}`, { headers: { authorization: "Bearer owner" } })).json();
const shot = async (s, name) => shots && s.page.screenshot({ path: `${shots}/${name}.png` });

const browser = await chromium.launch({
  args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
});

let ipNo = 0;
async function device(label, locale) {
  const ctx = await browser.newContext({
    ...devices["iPhone 15"],
    locale,
    permissions: ["camera", "microphone", "clipboard-read", "clipboard-write"],
    extraHTTPHeaders: { "x-real-ip": `10.0.1.${++ipNo}` },
  });
  const page = await ctx.newPage();
  const s = { label, ctx, page, errors: [] };
  page.on("console", (m) => m.type() === "error" && s.errors.push(m.text()));
  page.on("pageerror", (e) => s.errors.push(e.message));
  page.on("dialog", (d) => d.accept());
  return s;
}

async function signUp(s, { email, username, name, lang, via = "welcome" }) {
  if (via === "welcome") {
    await s.page.goto(base);
    await s.page.click('[data-testid="welcome-sign-in"]');
    await s.page.click('[data-testid="auth-switch"]'); // default is "sign in"
  }
  await s.page.waitForSelector('[data-testid="auth-screen"]');
  await s.page.fill("#email", email);
  await s.page.fill("#password", PASSWORD);
  await s.page.click('[data-testid="auth-submit"]');
  await s.page.waitForSelector('[data-testid="profile-setup"]', { timeout: 15_000 });
  await s.page.fill("#username", username);
  await s.page.waitForFunction(() => document.querySelector('[data-testid="username-hint"]')?.className.includes("30d158"), null, { timeout: 5_000 });
  await s.page.fill("#display-name", name);
  await s.page.selectOption("#setup-lang", lang);
  await s.page.click('[data-testid="setup-submit"]');
}

async function signIn(s, email, password = PASSWORD) {
  await s.page.goto(base);
  await s.page.click('[data-testid="welcome-sign-in"]');
  await s.page.fill("#email", email);
  await s.page.fill("#password", password);
  await s.page.click('[data-testid="auth-submit"]');
  await s.page.waitForSelector('[data-testid="chat-list"] [data-testid="account-button"][title^="@"]', { timeout: 20_000 });
}

const uidOf = (username) => dbAdmin(`usernames/${username}`);
const row = (title) => `[data-testid="chat-row"]:has([data-testid="chat-row-title"]:text-is("${title}"))`;
const lastText = (s) => s.page.locator('[data-testid="message-text"]').last().innerText();
async function sendText(s, text) {
  await s.page.fill('[data-testid="composer-input"]', text);
  await s.page.click('[data-testid="send-button"]');
}

const users = {
  anna: { email: `anna-${run}@example.com`, username: `anna_${run}`, name: "Anna", lang: "de" },
  burak: { email: `burak-${run}@example.com`, username: `burak_${run}`, name: "Burak", lang: "tr" },
  cem: { email: `cem-${run}@example.com`, username: `cem_${run}`, name: "Cem", lang: "en" },
};

// ---- 1. sign-up + unique @name ------------------------------------------------------------------
const A = await device("Anna", "de-DE");
await A.page.goto(base);
await A.page.waitForSelector('[data-testid="welcome"]');
check("signed out without chats → welcome screen", true);
await shot(A, "01-welcome");
await signUp(A, users.anna);
await A.page.waitForSelector('[data-testid="chats-empty"]', { timeout: 15_000 });
check("after sign-up: empty chat list", true);
A.uid = await uidOf(users.anna.username);
const profileA = await dbAdmin(`profiles/${A.uid}`);
check("profile stored with @name, name, language, public key", profileA?.username === users.anna.username && profileA?.name === "Anna" && /^[A-Za-z0-9_-]{87}$/.test(profileA?.pub ?? ""));
const keysA = await dbAdmin(`users/${A.uid}/keys`);
check("private key stored only encrypted (PBKDF2 600k + AES-GCM)", keysA?.iter === 600000 && typeof keysA?.wrapped === "string" && !JSON.stringify(keysA).includes("BEGIN"));
check("account key on the device is non-extractable ECDH", await A.page.evaluate(async (uid) => {
  const db = await new Promise((r, j) => { const q = indexedDB.open("askimchat"); q.onsuccess = () => r(q.result); q.onerror = j; });
  const v = await new Promise((r) => { const q = db.transaction("roomKeys").objectStore("roomKeys").get(`acct:${uid}`); q.onsuccess = () => r(q.result); });
  return v?.priv instanceof CryptoKey && v.priv.extractable === false && v.priv.algorithm.name === "ECDH";
}, A.uid));

const B = await device("Burak", "tr-TR");
await B.page.goto(base);
await B.page.click('[data-testid="welcome-sign-in"]');
await B.page.click('[data-testid="auth-switch"]');
await B.page.fill("#email", users.burak.email);
await B.page.fill("#password", PASSWORD);
await B.page.click('[data-testid="auth-submit"]');
await B.page.waitForSelector('[data-testid="profile-setup"]', { timeout: 15_000 });
await B.page.fill("#username", `@${users.anna.username.toUpperCase()}`);
check("taken @name is reported live", await until(async () => (await B.page.locator('[data-testid="username-hint"]').getAttribute("class")).includes("red")));
check("submit disabled for a taken @name", await B.page.isDisabled('[data-testid="setup-submit"]'));
await shot(B, "02-name-taken");
await B.page.fill("#username", users.burak.username);
await B.page.waitForFunction(() => document.querySelector('[data-testid="username-hint"]')?.className.includes("30d158"));
await B.page.fill("#display-name", "Burak");
await B.page.selectOption("#setup-lang", "tr");
await B.page.click('[data-testid="setup-submit"]');
await B.page.waitForSelector('[data-testid="chats-empty"]', { timeout: 15_000 });
B.uid = await uidOf(users.burak.username);
check("second account with its own @name", typeof B.uid === "string" && B.uid !== A.uid && (await dbAdmin(`profiles/${B.uid}`))?.lang === "tr");

// ---- 2. start a 1:1 chat by exact @name -----------------------------------------------------------
await A.page.click('[data-testid="new-chat"]');
await A.page.waitForSelector('[data-testid="new-chat-sheet"]');
await A.page.fill('[data-testid="dm-username"]', `nobody_${run}`);
await A.page.click('[data-testid="dm-start"]');
check("unknown @name → error", await until(async () => (await A.page.locator('[data-testid="new-chat-sheet"] [role="alert"]').count()) > 0));
await A.page.fill('[data-testid="dm-username"]', users.anna.username);
await A.page.click('[data-testid="dm-start"]');
check("own @name → error", await until(async () => /selbst/.test(await A.page.locator('[data-testid="new-chat-sheet"] [role="alert"]').innerText())));
await A.page.fill('[data-testid="dm-username"]', `@${users.burak.username}`);
await A.page.click('[data-testid="dm-start"]');
await A.page.waitForSelector('[data-testid="chat-screen"]');
check("1:1 chat opens with the partner's name", (await A.page.innerText('[data-testid="room-title"]')) === "Burak");
check("header shows the partner's @name", await until(async () => (await A.page.innerText('[data-testid="chat-subtitle"]')).includes(`@${users.burak.username}`)));
check("1:1 chat: no invite link and no leave button", (await A.page.locator('[data-testid="copy-invite"], [data-testid="leave"]').count()) === 0);
const dmId = [A.uid, B.uid].sort().join("_");

await sendText(A, "Hallo Burak");
await B.page.waitForSelector(`${row("Anna")}[data-unread="1"]`, { timeout: 15_000 });
check("recipient's chat list shows the new chat as unread", true);
check("chat list preview shows the message in the reader's language", await until(async () => (await B.page.innerText(`${row("Anna")} [data-testid="chat-row-preview"]`)).includes("[tr] Hallo Burak"), 15_000));
await shot(B, "03-chat-list-unread");
await B.page.click(row("Anna"));
await B.page.waitForSelector('[data-testid="chat-screen"]');
check("message translated for the recipient", await until(async () => (await lastText(B)) === "[tr] Hallo Burak", 15_000), await lastText(B).catch(() => ""));
check("partner's messages have no sender label in 1:1 chats", (await B.page.locator('[data-testid="message"] p.font-semibold').count()) === 0);
await sendText(B, "Merhaba Anna");
check("reply arrives translated", await until(async () => (await lastText(A)) === "[de] Merhaba Anna", 15_000));
const stored = await dbAdmin(`dms/${dmId}/messages`);
check("messages carry the sender's account", Object.keys(stored ?? {}).length === 2 && Object.values(stored).every((m) => m.uid === A.uid || m.uid === B.uid));

// ---- 3. end-to-end encrypted photo (ECDH-derived key) -----------------------------------------------
await A.page.click('[data-testid="camera-button"]');
await A.page.waitForFunction(() => document.querySelector('[data-testid="camera-video"]')?.videoWidth > 0, null, { timeout: 15_000 });
const box = await A.page.locator('[data-testid="camera-shutter"]').boundingBox();
await A.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
await A.page.mouse.down();
await sleep(80);
await A.page.mouse.up();
await A.page.waitForSelector('[data-testid="preview-img"]', { timeout: 15_000 });
const toggle = A.page.locator('[data-testid="save-toggle"]');
if ((await toggle.getAttribute("aria-pressed")) !== "true") await toggle.click();
await A.page.click('[data-testid="media-send"]');
await A.page.waitForSelector('[data-testid="camera"]', { state: "detached", timeout: 30_000 });
const theirsReady = '[data-testid="message"][data-mine="0"][data-kind="image"][data-media-state="ready"] >> [data-testid="media-img"]';
await B.page.waitForSelector(theirsReady, { timeout: 25_000 });
check("partner decrypts the photo (same ECDH-derived key)", await B.page.evaluate(() => [...document.querySelectorAll('[data-testid="media-img"]')].at(-1).naturalWidth > 0));
const chunks = await dbAdmin(`dms/${dmId}/chunks`);
check("photo stored only as ciphertext in the 1:1 chat", chunks && Object.keys(chunks).length > 0 && Object.values(chunks).every((c) => typeof c["0"] === "string" && !c["0"].startsWith("/9j/")));
await shot(B, "04-dm-photo");

// ---- 4. profile link (?u=) for someone without an account -------------------------------------------
const C = await device("Cem", "en-US");
await C.page.goto(`${base}/?u=${users.anna.username}`);
await C.page.waitForSelector('[data-testid="invite-sign-in"]');
check("profile link explains the sign-in", (await C.page.innerText('[data-testid="invite-sign-in"]')).includes(`@${users.anna.username}`));
check("profile link removed from the address bar", new URL(C.page.url()).search === "");
await signUp(C, { ...users.cem, via: "link" });
await C.page.waitForSelector('[data-testid="chat-screen"]', { timeout: 15_000 });
check("after sign-up the chat with the linked @name opens", (await C.page.innerText('[data-testid="room-title"]')) === "Anna");
await sendText(C, "Hi Anna");
C.uid = await uidOf(users.cem.username);
const dmAC = [A.uid, C.uid].sort().join("_");
check("message from the profile-link chat is stored in the 1:1 chat", await until(async () => Object.values((await dbAdmin(`dms/${dmAC}/messages`)) ?? {}).some((m) => m.text === "Hi Anna" && m.uid === C.uid)));
check("chat appears in both chat lists", (await dbAdmin(`users/${A.uid}/chats/${dmAC}`)) > 0 && (await dbAdmin(`users/${C.uid}/chats/${dmAC}`)) > 0);

// ---- 5. second device: sign in, key restored from the encrypted backup ------------------------------
const A2 = await device("Anna (2nd device)", "de-DE");
await signIn(A2, users.anna.email);
await A2.page.waitForSelector(row("Burak"), { timeout: 15_000 });
check("second device: 1:1 chats come with the account", (await A2.page.locator(row("Cem")).count()) === 1);
check("chat list sorted by latest activity", (await A2.page.locator('[data-testid="chat-row-title"]').first().innerText()) === "Cem");
await shot(A2, "05-second-device-list");
const tag = `d${dmId.split("_")[0].slice(0, 7)}${dmId.split("_")[1].slice(0, 8)}`;
await A2.page.goto(`${base}/?open=${tag}`);
await A2.page.waitForSelector('[data-testid="chat-screen"]', { timeout: 15_000 });
check("notification deep link (?open=tag) opens the 1:1 chat", (await A2.page.innerText('[data-testid="room-title"]')) === "Burak");
await A2.page.waitForSelector('[data-testid="message"][data-mine="1"][data-kind="image"][data-media-state="ready"] >> [data-testid="media-img"]', { timeout: 25_000 });
check("second device decrypts the own photo (key from the password backup)", true);
check("own messages from the other device count as mine", (await A2.page.locator('[data-testid="message"][data-mine="1"]').count()) >= 2);
await A2.page.click('[data-testid="back"]');
await A2.page.waitForSelector('[data-testid="chat-list"]');
check("back returns to the chat list", true);

// ---- 6. push for 1:1 chats: registration per account, notify with the sender's ID token -------------
await fetch(`${PUSH}/reset`, { method: "POST" });
const ecdh = createECDH("prime256v1");
ecdh.generateKeys();
const authSecret = randomBytes(16);
const signInRest = async (email, password = PASSWORD) =>
  (await (await fetch(`${AUTH}/accounts:signInWithPassword?key=test`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password, returnSecureToken: true }) })).json()).idToken;
const bToken = await signInRest(users.burak.email);
const aToken = await signInRest(users.anna.email);
const rest = (path, token, method = "GET", body) =>
  fetch(`${DB}/${path}.json?ns=${NS}&auth=${token}`, { method, headers: body ? { "content-type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
const subRes = await rest(`users/${B.uid}/push/burakphone01`, bToken, "PUT", {
  endpoint: `${PUSH}/push/burak-${run}`,
  p256dh: ecdh.getPublicKey().toString("base64url"),
  auth: authSecret.toString("base64url"),
  lang: "tr",
  muted: false,
  ts: { ".sv": "timestamp" },
});
check("device registers once per account", subRes.ok);
const msgId = `-Npush${randomBytes(7).toString("hex")}`.slice(0, 20);
await rest("", aToken, "PATCH", {
  [`dms/${dmId}/messages/${msgId}`]: { sender: "Anna", senderId: "annadevice01", uid: A.uid, text: "Push test", sourceLang: "de", timestamp: { ".sv": "timestamp" } },
  [`users/${A.uid}/chats/${dmId}`]: { ".sv": "timestamp" },
  [`users/${B.uid}/chats/${dmId}`]: { ".sv": "timestamp" },
});
const origin = { origin: base, "content-type": "application/json" };
const appToken = (await (await fetch(`${base}/api/token`, { method: "POST", headers: origin, body: "{}" })).json()).token;
const notify = (token, body) =>
  fetch(`${base}/api/push/notify`, {
    method: "POST",
    headers: { ...origin, "x-app-token": appToken, ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
check("notify without ID token → 401", (await notify(null, { dmId, messageId: msgId })).status === 401);
const cToken = await signInRest(users.cem.email);
check("notify by a non-member → 403", (await notify(cToken, { dmId, messageId: msgId })).status === 403);
const nres = await notify(aToken, { dmId, messageId: msgId });
const nbody = await nres.json();
check("notify by the sender → partner's device notified", nres.ok && nbody.sent === 1, JSON.stringify(nbody));
const rec = (await (await fetch(`${PUSH}/received`)).json()).find((r) => r.path === `/push/burak-${run}`);
const payload = rec ? JSON.parse(ece.decrypt(Buffer.from(rec.body, "base64"), { version: "aes128gcm", privateKey: ecdh, authSecret }).toString()) : null;
check("push payload: translated, chat tag of the 1:1 chat", payload?.body === "[tr] Push test" && payload?.room === tag && payload?.title === "Anna", JSON.stringify(payload));
check("second notify for the same message is deduplicated", (await (await notify(aToken, { dmId, messageId: msgId })).json()).duplicate === true);

// ---- 7. sign out ------------------------------------------------------------------------------------
await A2.page.click('[data-testid="account-button"]');
await A2.page.waitForSelector('[data-testid="account-sheet"]');
check("account sheet shows the own @name", (await A2.page.innerText('[data-testid="my-username"]')).includes(`@${users.anna.username}`));
check("account sheet shows a QR code for the profile link", (await A2.page.locator('[data-testid="account-sheet"] svg[role="img"]').getAttribute("aria-label")).endsWith(`/?u=${users.anna.username}`));
await shot(A2, "06-account-sheet");
await A2.page.click('[data-testid="sign-out"]');
await A2.page.waitForSelector('[data-testid="welcome"]', { timeout: 10_000 });
check("sign-out → welcome screen, key removed from the device", await A2.page.evaluate(async (uid) => {
  const db = await new Promise((r, j) => { const q = indexedDB.open("askimchat"); q.onsuccess = () => r(q.result); q.onerror = j; });
  return new Promise((r) => { const q = db.transaction("roomKeys").objectStore("roomKeys").get(`acct:${uid}`); q.onsuccess = () => r(q.result === undefined); });
}, A.uid));

// ---- 8. password reset (simulated: new password set outside the app) ---------------------------------
await fetch(`${AUTH}/accounts:update?key=test`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ idToken: aToken, password: "new-pass-2", returnSecureToken: true }) });
const A3 = await device("Anna (after reset)", "de-DE");
await signIn(A3, users.anna.email, "new-pass-2");
await A3.page.waitForSelector('[data-testid="chat-list"] [role="status"]', { timeout: 10_000 });
check("after a password reset: notice about older media", (await A3.page.innerText('[data-testid="chat-list"] [role="status"]')).includes("zurückgesetzt"));
const newPub = (await dbAdmin(`profiles/${A.uid}`))?.pub;
check("new key pair after a password reset", newPub && newPub !== profileA.pub);

for (const s of [A, B, C, A2, A3]) {
  const relevant = s.errors.filter((e) => !/favicon|status of 40[13]/i.test(e));
  check(`${s.label}: no console errors / CSP violations`, relevant.length === 0, relevant.slice(0, 3).join(" | "));
}

await browser.close();
console.log(failed ? `\n${failed} account check(s) FAILED` : "\nAll account checks passed");
process.exit(failed ? 1 : 0);
