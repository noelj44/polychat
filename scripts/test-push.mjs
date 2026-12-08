// Local end-to-end test of push notifications – emulator, mock Gemini and mock push service only.
//
// Setup (see README → Tests):
//   RTDB emulator on 127.0.0.1:9000, node scripts/mock-gemini.mjs 9999,
//   node scripts/mock-push.mjs <cert.pem> <key.pem> 9998,
//   Next production server with test VAPID keys, PUSH_TEST_ENDPOINT_HOST=localhost:9998
//   and NODE_EXTRA_CA_CERTS=<cert.pem>.
// Usage: NODE_EXTRA_CA_CERTS=<cert.pem> NEXT_PUBLIC_VAPID_PUBLIC_KEY=… VAPID_SUBJECT=… \
//        node scripts/test-push.mjs [base-url] [screenshot-dir]
//
// The browser's real push service can't be reached from a test, so PushManager.subscribe is
// stubbed with a subscription whose keys this script holds: the server's encrypted push is
// then decrypted here, its VAPID signature verified, and the payload delivered to the real
// service worker via the DevTools protocol.
import { createECDH, createPublicKey, randomBytes, verify } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium, devices } = require("playwright");
const ece = require("http_ece");

const base = (process.argv[2] ?? "http://localhost:3000").replace(/\/$/, "");
const shots = process.argv[3] ?? "push-shots";
await mkdir(shots, { recursive: true });
const PUSH = "https://localhost:9998";
const GEMINI = "http://127.0.0.1:9999"; // scripts/mock-gemini.mjs (failure injection)
const DB = "http://127.0.0.1:9000";
const NS = "demo-polyglot-default-rtdb";
const VAPID_PUBLIC = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
const SUBJECT = process.env.VAPID_SUBJECT;
if (!VAPID_PUBLIC || !SUBJECT) throw new Error("NEXT_PUBLIC_VAPID_PUBLIC_KEY and VAPID_SUBJECT must be set");

const room = `push-${Date.now().toString(36)}`;
const pin = `pin-${Math.random().toString(36).slice(2, 8)}`;
let failed = 0;
function check(name, cond, info = "") {
  if (!cond) failed++;
  console.log(`${cond ? "✓" : "✗"} ${name}${info ? ` (${info})` : ""}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, timeout = 10_000, step = 100) {
  const end = Date.now() + timeout;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) return v;
    await sleep(step);
  }
}

// ---- helpers: database, mock push service, crypto --------------------------------
const dbGet = async (path) => (await fetch(`${DB}/${path}.json?ns=${NS}`)).json();
const dbPut = async (path, body) =>
  fetch(`${DB}/${path}.json?ns=${NS}`, { method: "PUT", body: JSON.stringify(body) }).then((r) => r.status);
const received = async () => (await fetch(`${PUSH}/received`)).json();

function subscriber(pathName) {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  const auth = randomBytes(16);
  return {
    ecdh,
    auth,
    endpoint: `${PUSH}/push/${pathName}`,
    p256dh: ecdh.getPublicKey().toString("base64url"),
    authB64: auth.toString("base64url"),
  };
}

function decryptPush(rec, sub) {
  const plain = ece.decrypt(Buffer.from(rec.body, "base64"), {
    version: "aes128gcm",
    privateKey: sub.ecdh,
    authSecret: sub.auth,
  });
  return plain.toString("utf8");
}

function verifyVapid(rec) {
  const m = /^vapid t=([^,]+),\s*k=(.+)$/.exec(rec.headers.authorization ?? "");
  if (!m) return { ok: false, why: "no vapid authorization header" };
  const [h, p, s] = m[1].split(".");
  const header = JSON.parse(Buffer.from(h, "base64url").toString());
  const claims = JSON.parse(Buffer.from(p, "base64url").toString());
  const pub = Buffer.from(m[2], "base64url");
  const key = createPublicKey({
    key: { kty: "EC", crv: "P-256", x: pub.subarray(1, 33).toString("base64url"), y: pub.subarray(33).toString("base64url") },
    format: "jwk",
  });
  const sigOk = verify("sha256", Buffer.from(`${h}.${p}`), { key, dsaEncoding: "ieee-p1363" }, Buffer.from(s, "base64url"));
  const now = Date.now() / 1000;
  const ok =
    sigOk &&
    header.alg === "ES256" &&
    m[2] === VAPID_PUBLIC &&
    claims.aud === PUSH &&
    claims.sub === SUBJECT &&
    claims.exp > now &&
    claims.exp <= now + 24 * 3600 + 60;
  return { ok, why: JSON.stringify({ sigOk, alg: header.alg, aud: claims.aud, sub: claims.sub }) };
}

// ---- browser sessions ----------------------------------------------------------------
// Full Chromium in new headless mode: unlike the headless shell it supports notifications
// (permission "default" → grantable, service-worker notifications are kept).
const browser = await chromium.launch({ channel: "chromium" });
const device = devices["iPhone 15"] ?? devices["iPhone 14"];

async function newContext(sub) {
  const ctx = await browser.newContext({ ...device });
  // Record /api/push/notify answers in the page (keepalive requests don't show up as
  // Playwright response events).
  await ctx.addInitScript(() => {
    const orig = window.fetch.bind(window);
    window.__notify = [];
    window.fetch = async (...args) => {
      const res = await orig(...args);
      const url = String(args[0] instanceof Request ? args[0].url : args[0]);
      if (url.endsWith("/api/push/notify")) {
        res.clone().json().then(
          (body) => window.__notify.push({ status: res.status, body }),
          () => window.__notify.push({ status: res.status, body: null }),
        );
      }
      return res;
    };
  });
  if (sub) {
    // "User taps Allow" → grant the permission for real, then report it like the browser would.
    await ctx.exposeBinding("__grantNotifications", async () => {
      await ctx.grantPermissions(["notifications"], { origin: base });
    });
    await ctx.addInitScript(({ endpoint, p256dh, auth }) => {
      const bytes = (s) => {
        const b = atob((s + "=".repeat((4 - (s.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/"));
        return Uint8Array.from(b, (c) => c.charCodeAt(0)).buffer;
      };
      let current = null;
      PushManager.prototype.getSubscription = async () => current;
      PushManager.prototype.subscribe = async (opts) => {
        window.__subscribeCalls = (window.__subscribeCalls ?? 0) + 1;
        const k = opts.applicationServerKey;
        const key = k instanceof ArrayBuffer ? k : k.buffer.slice(k.byteOffset, k.byteOffset + k.byteLength);
        window.__appServerKey = btoa(String.fromCharCode(...new Uint8Array(key)))
          .replace(/\+/g, "-")
          .replace(/\//g, "_")
          .replace(/=+$/, "");
        current = {
          endpoint,
          expirationTime: null,
          options: { userVisibleOnly: opts.userVisibleOnly, applicationServerKey: key },
          getKey: (n) => bytes(n === "p256dh" ? p256dh : auth),
          toJSON: () => ({ endpoint, expirationTime: null, keys: { p256dh, auth } }),
          unsubscribe: async () => ((current = null), true),
        };
        window.__userVisibleOnly = opts.userVisibleOnly;
        return current;
      };
      Notification.requestPermission = async () => {
        await window.__grantNotifications();
        return Notification.permission;
      };
    }, { endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.authB64 });
  }
  return ctx;
}

function track(s, page) {
  s.page = page;
  page.on("console", (m) => m.type() === "error" && s.errors.push(m.text()));
  page.on("pageerror", (e) => s.errors.push(e.message));
  page.on("dialog", (d) => d.accept());
  page.on("request", (r) => r.url().includes("/api/translate") && s.translateCalls++);
}

async function join(label, name, lang, sub) {
  const ctx = await newContext(sub);
  const s = { label, ctx, errors: [], translateCalls: 0 };
  track(s, await ctx.newPage());
  await s.page.goto(`${base}/?room=${encodeURIComponent(room)}`);
  await s.page.fill("#name", name);
  await s.page.fill("#room", room);
  await s.page.fill("#pin", pin);
  await s.page.selectOption("#lang", lang);
  await s.page.click('button[type="submit"]');
  await s.page.waitForSelector('[data-testid="chat-screen"]');
  await s.page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  s.deviceId = await s.page.evaluate(() => localStorage.getItem("polyglot_device_id"));
  s.roomHash = await s.page.evaluate(() => localStorage.getItem("polyglot_active"));
  return s;
}

async function reopen(s) {
  track(s, await s.ctx.newPage());
  s.translateCalls = 0;
  await s.page.goto(base);
  await s.page.waitForSelector('[data-testid="chat-screen"]');
  await s.page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
}

const setHidden = (page, hidden) =>
  page.evaluate((h) => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => h });
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (h ? "hidden" : "visible") });
    document.dispatchEvent(new Event("visibilitychange"));
  }, hidden);

async function send(s, text) {
  const notifies = () => s.page.evaluate(() => window.__notify);
  const before = (await notifies()).length;
  await s.page.fill('[data-testid="composer-input"]', text);
  await s.page.click('[data-testid="send-button"]');
  const list = await until(async () => {
    const l = await notifies();
    return l.length > before ? l : null;
  }, 15_000);
  const id = await s.page.evaluate(
    (t) =>
      [...document.querySelectorAll('[data-testid="message"]')]
        .find((m) => m.querySelector('[data-testid="message-text"]')?.textContent === t)
        ?.getAttribute("data-id"),
    text,
  );
  return { id, notify: list?.[before] };
}

async function waitPush(count) {
  return until(async () => {
    const list = await received();
    return list.length >= count ? list : null;
  }, 15_000);
}

await fetch(`${PUSH}/reset`, { method: "POST" });

// ---- 1) Subscribing --------------------------------------------------------------------
const subB = subscriber(`b-${randomBytes(6).toString("hex")}`);
const A = await join("A", "Anna", "de");
const B = await join("B", "Burak", "tr", subB);

const promptA = await A.page.isVisible('[data-testid="push-prompt"]');
const promptB = await B.page.isVisible('[data-testid="push-prompt"]');
check("push prompt shown when permission not decided yet", promptA && promptB);
check("Turkish prompt text for the Turkish user", (await B.page.textContent('[data-testid="push-prompt"]'))?.includes("Bildirim"));
await B.page.screenshot({ path: `${shots}/push-prompt-tr.png` });

await B.page.click('[data-testid="push-enable"]');
const toastB = await until(() => B.page.textContent('[data-testid="toast"]').catch(() => null), 10_000);
check("enable → permission granted + confirmation toast", toastB === "Bildirimler açıldı", String(toastB));
check("subscribed with userVisibleOnly + the server's VAPID key", await B.page.evaluate((k) => window.__userVisibleOnly === true && window.__appServerKey === k, VAPID_PUBLIC));
check("prompt disappears after enabling", await until(async () => !(await B.page.isVisible('[data-testid="push-prompt"]')), 5000));

const rec = await until(() => dbGet(`rooms/${B.roomHash}/push/${B.deviceId}`).then((v) => v || null), 8000);
check(
  "subscription stored for the room (endpoint, keys, language, not muted)",
  rec && rec.endpoint === subB.endpoint && rec.p256dh === subB.p256dh && rec.auth === subB.authB64 && rec.lang === "tr" && rec.muted === false && typeof rec.ts === "number",
  JSON.stringify(rec)?.slice(0, 120),
);

await A.page.click('[data-testid="push-prompt"] button[aria-label="Schließen"]');
check("prompt can be dismissed", !(await A.page.isVisible('[data-testid="push-prompt"]')));
await A.page.reload();
await A.page.waitForSelector('[data-testid="chat-screen"]');
check("dismissal is remembered", !(await A.page.isVisible('[data-testid="push-prompt"]')));
check("no subscription for the device that dismissed", (await dbGet(`rooms/${A.roomHash}/push/${A.deviceId}`)) === null);

// ---- 2) Presence: no notification while the chat is on screen --------------------------
const pres = await until(() => dbGet(`rooms/${B.roomHash}/presence/${B.deviceId}`), 5000);
check("presence set while the chat is visible", typeof pres === "number");
const m1 = await send(A, "Hallo Burak");
check("recipient looking at the chat → no push", m1.notify?.status === 200 && m1.notify.body?.sent === 0, JSON.stringify(m1.notify));
await sleep(500);
check("push service not called", (await received()).length === 0);

// ---- 3) App in background → translated, encrypted, VAPID-signed push -------------------
await setHidden(B.page, true);
check("presence removed when the app goes to the background", (await until(async () => (await dbGet(`rooms/${B.roomHash}/presence/${B.deviceId}`)) === null, 5000)) === true);
const m2 = await send(A, "Wie geht's dir?");
check("notify → 1 push sent", m2.notify?.status === 200 && m2.notify.body?.sent === 1, JSON.stringify(m2.notify));
const list2 = await waitPush(1);
const push2 = list2?.[0];
check("push delivered to the subscription endpoint", push2?.path === new URL(subB.endpoint).pathname);
check(
  "push headers: aes128gcm, TTL, urgency high",
  push2?.headers["content-encoding"] === "aes128gcm" && Number(push2?.headers.ttl) > 0 && push2?.headers.urgency === "high",
);
const vap = push2 ? verifyVapid(push2) : { ok: false };
check("VAPID JWT valid (ES256 signature, audience, subject, expiry, key)", vap.ok, vap.why);
let payload2 = null;
let plain2 = "";
try {
  plain2 = decryptPush(push2, subB);
  payload2 = JSON.parse(plain2);
} catch (e) {
  console.log("  decrypt error:", e.message);
}
check("payload decrypts with the subscriber's private key", Boolean(payload2));
check(
  "payload: sender as title, text translated into the recipient's language",
  payload2?.title === "Anna" && payload2?.body === "[tr] Wie geht's dir?" && payload2?.lang === "tr" && payload2?.full === true,
  JSON.stringify(payload2),
);
check("payload: message id + room tag", payload2?.id === m2.id && payload2?.room === B.roomHash.slice(0, 16));

// ---- 4) Dedupe: a message notifies at most once ----------------------------------------
const again = await A.page.evaluate(
  async ({ roomHash, messageId }) => {
    const t = await (await fetch("/api/token", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).json();
    const r = await fetch("/api/push/notify", {
      method: "POST",
      headers: { "content-type": "application/json", "x-app-token": t.token },
      body: JSON.stringify({ roomHash, messageId }),
    });
    return { status: r.status, body: await r.json() };
  },
  { roomHash: A.roomHash, messageId: m2.id },
);
check("repeated notify for the same message is ignored", again.status === 200 && again.body.duplicate === true && again.body.sent === 0, JSON.stringify(again));
await sleep(400);
check("no second push", (await received()).length === 1);

// ---- 5) Service worker shows the notification -----------------------------------------
const cdp = await B.ctx.newCDPSession(B.page);
const regs = new Map();
cdp.on("ServiceWorker.workerRegistrationUpdated", (e) =>
  e.registrations.forEach((r) => !r.isDeleted && regs.set(r.scopeURL, r.registrationId)),
);
await cdp.send("ServiceWorker.enable");
const regId = await until(() => regs.get(`${base}/`), 5000);
await cdp.send("ServiceWorker.deliverPushMessage", { origin: base, registrationId: regId, data: plain2 });
const notes = await until(
  () =>
    B.page.evaluate(async () => {
      const list = await (await navigator.serviceWorker.getRegistration()).getNotifications();
      return list.length ? list.map((n) => ({ title: n.title, body: n.body, tag: n.tag, icon: n.icon, badge: n.badge, data: n.data })) : null;
    }),
  5000,
);
const n0 = notes?.[0];
check(
  "notification shown: title, translated body, icon, badge, tag",
  n0?.title === "Anna" && n0?.body === "[tr] Wie geht's dir?" && n0?.icon.endsWith("/icon-192.png") && n0?.badge.endsWith("/badge-96.png") && n0?.tag === m2.id,
  JSON.stringify(n0),
);
check("notification carries the room tag (for clearing)", n0?.data?.room === B.roomHash.slice(0, 16));
await setHidden(B.page, false);
check(
  "opening the chat clears its notifications",
  await until(() => B.page.evaluate(async () => (await (await navigator.serviceWorker.getRegistration()).getNotifications()).length === 0), 5000),
);
check("presence back when the chat is visible again", typeof (await until(() => dbGet(`rooms/${B.roomHash}/presence/${B.deviceId}`), 5000)) === "number");

// ---- 6) App closed → push; reopening reuses the pushed translation (no 2nd API call) ----
await B.page.close();
check("presence removed when the app is closed", (await until(async () => (await dbGet(`rooms/${B.roomHash}/presence/${B.deviceId}`)) === null, 8000)) === true);
const m3 = await send(A, "Bis morgen, schlaf gut");
check("app closed → push sent", m3.notify?.body?.sent === 1, JSON.stringify(m3.notify));
const list3 = await waitPush(2);
const plain3 = list3 ? decryptPush(list3[1], subB) : "{}";
check("translated text in push", JSON.parse(plain3).body === "[tr] Bis morgen, schlaf gut");
const bg = await B.ctx.newPage();
const cdp2 = await B.ctx.newCDPSession(bg);
await cdp2.send("ServiceWorker.enable");
await cdp2.send("ServiceWorker.deliverPushMessage", { origin: base, registrationId: regId, data: plain3 });
await sleep(800);
await bg.close();
await reopen(B);
await B.page.waitForFunction(
  () => [...document.querySelectorAll('[data-testid="message-text"]')].some((e) => e.textContent === "[tr] Bis morgen, schlaf gut"),
  null,
  { timeout: 10_000 },
);
check("reopened app shows the translation from the push", true);
check("…without calling the translation API again", B.translateCalls === 0 && (await B.page.evaluate(() => window.__polyglot.apiCalls())) === 0, String(B.translateCalls));

// ---- 7) Mute: no notifications ------------------------------------------------------------
await B.page.click('[data-testid="mute-toggle"]');
check("mute toast", (await until(() => B.page.textContent('[data-testid="toast"]').catch(() => null), 3000)) === "Sessiz: ses ve bildirim yok");
check("muted state stored on the subscription", await until(async () => (await dbGet(`rooms/${B.roomHash}/push/${B.deviceId}/muted`)) === true, 5000));
await setHidden(B.page, true);
await until(async () => (await dbGet(`rooms/${B.roomHash}/presence/${B.deviceId}`)) === null, 5000);
const m4 = await send(A, "Bist du da?");
await sleep(400);
check("muted device gets no push", m4.notify?.body?.sent === 0 && (await received()).length === 2, JSON.stringify(m4.notify));
await setHidden(B.page, false);
await B.page.click('[data-testid="mute-toggle"]');
check("unmute stored", await until(async () => (await dbGet(`rooms/${B.roomHash}/push/${B.deviceId}/muted`)) === false, 5000));

// ---- 8) Expired subscriptions are removed; foreign endpoints are never called ------------
const gone = subscriber("gone-1");
const ssrf = subscriber("ssrf");
const fakeRecord = (s) => ({ endpoint: s.endpoint, p256dh: s.p256dh, auth: s.authB64, lang: "de", muted: false, ts: { ".sv": "timestamp" } });
check("seed expired subscription", (await dbPut(`rooms/${B.roomHash}/push/gonedevice0001`, fakeRecord(gone))) === 200);
check(
  "seed subscription with a non-push-service endpoint",
  (await dbPut(`rooms/${B.roomHash}/push/ssrfdevice0001`, { ...fakeRecord(ssrf), endpoint: "https://127.0.0.1:9998/push/ssrf" })) === 200,
);
await setHidden(B.page, true);
await until(async () => (await dbGet(`rooms/${B.roomHash}/presence/${B.deviceId}`)) === null, 5000);
const m5 = await send(A, "Letzte Nachricht");
check("push to B sent, expired one removed", m5.notify?.body?.sent === 1 && m5.notify.body.removed === 1, JSON.stringify(m5.notify));
const paths = (await received()).map((r) => r.path);
check("expired endpoint was tried (410)", paths.includes("/push/gone-1"));
check("foreign endpoint never called (SSRF guard)", !paths.includes("/push/ssrf"), paths.join(","));
check("expired subscription deleted from the database", (await dbGet(`rooms/${B.roomHash}/push/gonedevice0001`)) === null);
const germanPush = (await received()).find((r) => r.path === "/push/gone-1");
check("each recipient gets its own language", germanPush && JSON.parse(decryptPush(germanPush, gone)).body === "Letzte Nachricht");

// ---- 9) Own messages never notify the sender's device ----------------------------------
await dbPut(`rooms/${B.roomHash}/push/ssrfdevice0001`, null);
const ownBefore = (await received()).length;
const m6 = await send(B, "Kendi mesajım");
await sleep(400);
check("sender's own device is not notified", m6.notify?.body?.sent === 0 && (await received()).length === ownBefore, JSON.stringify(m6.notify));

// ---- 10) API hardening ----------------------------------------------------------------
const origin = { origin: base };
const tok = (await (await fetch(`${base}/api/token`, { method: "POST", headers: { ...origin, "content-type": "application/json" }, body: "{}" })).json()).token;
async function api(body, headers = {}) {
  const r = await fetch(`${base}/api/push/notify`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  return r.status;
}
const valid = { roomHash: B.roomHash, messageId: m5.id };
check("no origin → 403", (await api(valid, { "x-app-token": tok })) === 403);
check("foreign origin → 403", (await api(valid, { origin: "https://evil.example", "x-app-token": tok })) === 403);
check("wrong content type → 415", (await api(valid, { ...origin, "content-type": "text/plain", "x-app-token": tok })) === 415);
check("invalid JSON → 400", (await api("{nope", { ...origin, "x-app-token": tok })) === 400);
check("bad room hash → 400", (await api({ ...valid, roomHash: "abc" }, { ...origin, "x-app-token": tok })) === 400);
check("bad message id → 400", (await api({ ...valid, messageId: "../../x" }, { ...origin, "x-app-token": tok })) === 400);
check("missing token → 401", (await api(valid, origin)) === 401);
check("forged token → 401", (await api(valid, { ...origin, "x-app-token": "1.abc" })) === 401);
check("unknown message → 404", (await api({ ...valid, messageId: "-Nzzzzzzzzzzzzzzzzzz" }, { ...origin, "x-app-token": tok })) === 404);

// ---- 10b) Gemini hangs: push falls back to the original, the app still translates ---------
const geminiHang = (match, count, mode = "hang") =>
  fetch(`${GEMINI}/fail-next`, { method: "POST", body: JSON.stringify({ match, count, mode }) });
// Unique texts per run: the server caches translations in memory across test runs.
const run = randomBytes(3).toString("hex");
const HICCUP = `Kurzer Hänger ${run}`;
const OUTAGE = `Totalausfall ${run}`;
const pushesToB = async () => (await received()).filter((r) => r.path === new URL(subB.endpoint).pathname);
// B's app is closed, so only the push translation talks to Gemini (an open app would translate too).
await B.page.close();
await until(async () => (await dbGet(`rooms/${B.roomHash}/presence/${B.deviceId}`)) === null, 8000);

// First model hangs → the fallback model still translates within the push budget.
await geminiHang(HICCUP, 1);
const bBefore = (await pushesToB()).length;
const h1 = await send(A, HICCUP);
check("Gemini hangs once → push still sent", h1.notify?.body?.sent === 1, JSON.stringify(h1.notify));
const h1Push = (await until(async () => ((await pushesToB()).length > bBefore ? (await pushesToB()).at(-1) : null), 5000));
const h1Payload = h1Push ? JSON.parse(decryptPush(h1Push, subB)) : {};
check("…translated by the fallback model, reusable", h1Payload.body === `[tr] ${HICCUP}` && h1Payload.full === true, JSON.stringify(h1Payload));

// Gemini hangs for the whole budget → push shows the original, but must not be reused as translation.
await geminiHang(OUTAGE, 2);
const h2 = await send(A, OUTAGE);
check("Gemini down → push still sent (original text)", h2.notify?.body?.sent === 1, JSON.stringify(h2.notify));
const h2Push = (await until(async () => ((await pushesToB()).length > bBefore + 1 ? (await pushesToB()).at(-1) : null), 5000));
const h2Plain = h2Push ? decryptPush(h2Push, subB) : "{}";
const h2Payload = JSON.parse(h2Plain);
check("…marked as not reusable (full: false)", h2Payload.body === OUTAGE && h2Payload.full === false, h2Plain);

// Photos/videos: fixed label in the recipient's language – nothing to translate, content stays encrypted.
const mediaId = randomBytes(16).toString("hex");
await dbPut(`rooms/${A.roomHash}/chunks/${mediaId}/0`, `${"A".repeat(16)}.${"B".repeat(64)}`);
await dbPut(`rooms/${A.roomHash}/blobs/${mediaId}`, { kind: "image", viewOnce: true, n: 1, ts: { ".sv": "timestamp" } });
const mediaMsg = await (
  await fetch(`${DB}/rooms/${A.roomHash}/messages.json?ns=${NS}`, {
    method: "POST",
    body: JSON.stringify({ sender: "Anna", senderId: A.deviceId, sourceLang: "de", timestamp: { ".sv": "timestamp" }, media: { id: mediaId, kind: "image", w: 800, h: 600, viewOnce: true } }),
  })
).json();
const mediaNotify = await A.page.evaluate(
  async ({ roomHash, messageId }) => {
    const t = await (await fetch("/api/token", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).json();
    const r = await fetch("/api/push/notify", { method: "POST", headers: { "content-type": "application/json", "x-app-token": t.token }, body: JSON.stringify({ roomHash, messageId }) });
    return { status: r.status, body: await r.json() };
  },
  { roomHash: A.roomHash, messageId: mediaMsg.name },
);
check("photo message → push sent", mediaNotify.status === 200 && mediaNotify.body.sent === 1, JSON.stringify(mediaNotify));
const mPush = await until(async () => ((await pushesToB()).length > bBefore + 2 ? (await pushesToB()).at(-1) : null), 5000);
const mPayload = mPush ? JSON.parse(decryptPush(mPush, subB)) : {};
check("…body is '📷 Fotoğraf' (recipient's language), not reusable as translation", mPayload.body === "📷 Fotoğraf" && mPayload.full === false, JSON.stringify(mPayload));
await fetch(`${GEMINI}/reset`, { method: "POST" }); // Gemini is back
const bg2 = await B.ctx.newPage();
const cdp3 = await B.ctx.newCDPSession(bg2);
await cdp3.send("ServiceWorker.enable");
await cdp3.send("ServiceWorker.deliverPushMessage", { origin: base, registrationId: regId, data: h2Plain });
await sleep(800);
await bg2.close();
await reopen(B);
check(
  "reopened app translates it (no untranslated fallback as 'translation')",
  await B.page.waitForFunction(
    (t) => [...document.querySelectorAll('[data-testid="message-text"]')].some((e) => e.textContent === t),
    `[tr] ${OUTAGE}`,
    { timeout: 10_000 },
  ).then(() => true, () => false),
);

// Devices that stored such a fallback with the old version heal themselves on the next start.
await B.page.evaluate((o) => localStorage.setItem(`cache_${o.id}_tr`, o.text), { id: h1.id, text: HICCUP });
await B.page.close();
await reopen(B);
check(
  "stored untranslated fallback (old version) is translated again",
  await B.page.waitForFunction(
    (t) => [...document.querySelectorAll('[data-testid="message-text"]')].some((e) => e.textContent === t),
    `[tr] ${HICCUP}`,
    { timeout: 10_000 },
  ).then(() => true, () => false),
);
check("…and stored correctly", (await B.page.evaluate((id) => localStorage.getItem(`cache_${id}_tr`), h1.id)) === `[tr] ${HICCUP}`);

// Gemini overloaded (503 on all models) for ~20 s → the open app keeps retrying and translates.
const BUSY = `Überlastung ${run}`;
await geminiHang(BUSY, 9, "503"); // 3 server requests × 3 models
const errMark = B.errors.length; // the injected outage makes the browser log the failed requests (502)
await send(A, BUSY);
const busyStart = Date.now();
const busyOk = await B.page.waitForFunction(
  (t) => [...document.querySelectorAll('[data-testid="message-text"]')].some((e) => e.textContent === t),
  `[tr] ${BUSY}`,
  { timeout: 45_000 },
).then(() => true, () => false);
check("Gemini overloaded ~20 s → app retries and translates", busyOk, `${Math.round((Date.now() - busyStart) / 1000)} s`);
B.errors.splice(errMark, Infinity, ...B.errors.slice(errMark).filter((e) => !e.includes("status of 502")));
await fetch(`${GEMINI}/reset`, { method: "POST" });

// ---- 11) Leaving the room ends notifications ---------------------------------------------
await setHidden(B.page, false);
await B.page.click('[data-testid="leave"]');
await B.page.waitForSelector('[data-testid="chat-list"]');
check("leaving removes the subscription", await until(async () => (await dbGet(`rooms/${B.roomHash}/push/${B.deviceId}`)) === null, 5000));
check("leaving removes presence", await until(async () => (await dbGet(`rooms/${B.roomHash}/presence/${B.deviceId}`)) === null, 5000));

const errors = [...A.errors, ...B.errors];
check("no console errors", errors.length === 0, errors.slice(0, 3).join(" | "));

await browser.close();
console.log(failed ? `\n${failed} push check(s) FAILED` : "\nAll push checks passed");
process.exit(failed ? 1 : 0);
