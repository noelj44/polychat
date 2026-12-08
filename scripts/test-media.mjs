// End-to-end test for photos/videos (camera, gallery, view-once, save in chat, replies, unlock).
// Two phone contexts against a local build + Firebase emulator; Chromium's fake camera/mic.
// Usage: node scripts/test-media.mjs [base-url] [screenshot-dir]
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { deflateSync } from "node:zlib";

// Global Playwright install (pre-installed browser), not a project dependency.
const { chromium, devices } = createRequire(import.meta.url)("playwright");

const base = (process.argv[2] ?? "http://localhost:3000").replace(/\/$/, "");
const shots = process.argv[3] ?? "";
const DB = process.env.DB_URL ?? "http://127.0.0.1:9000";
const NS = process.env.DB_NS ?? "demo-polyglot-default-rtdb";
const room = `media-${randomBytes(4).toString("hex")}`;
const pin = `pin-${randomBytes(3).toString("hex")}`;
let failed = 0;
const check = (name, ok, info = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "✓" : "✗"} ${name}${info ? ` (${info})` : ""}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const dbGet = async (path) => (await fetch(`${DB}/${path}.json?ns=${NS}`)).json();
const shot = async (page, name) => shots && page.screenshot({ path: `${shots}/${name}.png` });

// A small valid PNG (gradient) for the gallery test, generated without extra dependencies.
function makePng(w, h) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const o = y * (w * 3 + 1) + 1 + x * 3;
      raw[o] = (x * 255) / w;
      raw[o + 1] = (y * 255) / h;
      raw[o + 2] = 160;
    }
  }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

const browser = await chromium.launch({
  channel: "chromium",
  args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
});

async function join(name, lang, ip) {
  const ctx = await browser.newContext({ ...devices["iPhone 15"], permissions: ["camera", "microphone"], extraHTTPHeaders: { "x-real-ip": ip } });
  const page = await ctx.newPage();
  const s = { ctx, page, errors: [] };
  page.on("console", (m) => m.type() === "error" && s.errors.push(m.text()));
  page.on("pageerror", (e) => s.errors.push(e.message));
  await page.goto(`${base}/?room=${encodeURIComponent(room)}`);
  await page.fill("#name", name);
  await page.fill("#room", room);
  await page.fill("#pin", pin);
  await page.selectOption("#lang", lang);
  await page.click('button[type="submit"]');
  await page.waitForSelector('[data-testid="chat-screen"]', { timeout: 30_000 });
  s.roomHash = await page.evaluate(() => localStorage.getItem("polyglot_active"));
  return s;
}

/** Mouse press on the shutter for `ms` (short = photo, long = video). */
async function press(page, ms) {
  const box = await page.locator('[data-testid="camera-shutter"]').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await sleep(ms);
  await page.mouse.up();
}

async function openCamera(s) {
  await s.page.click('[data-testid="camera-button"]');
  await s.page.waitForSelector('[data-testid="camera"]');
  await s.page.waitForFunction(() => document.querySelector('[data-testid="camera-video"]')?.videoWidth > 0, null, { timeout: 15_000 });
}

/** Sends what is in the preview; `save` = "save in chat" (photos only). Waits until the camera is closed. */
async function sendPreview(s, save) {
  const toggle = s.page.locator('[data-testid="save-toggle"]');
  if ((await toggle.count()) && (await toggle.getAttribute("aria-pressed")) !== String(save)) await toggle.click();
  await s.page.click('[data-testid="media-send"]');
  await s.page.waitForSelector('[data-testid="camera"]', { state: "detached", timeout: 30_000 });
}

// Last matching row (optionally with extra attribute/:has filters); descendants via " >> css".
const lastMine = (kind, extra = "") => `[data-testid="message"][data-mine="1"][data-kind="${kind}"]${extra} >> nth=-1`;
const lastTheirs = (kind, extra = "") => `[data-testid="message"][data-mine="0"][data-kind="${kind}"]${extra} >> nth=-1`;
async function mediaIdOf(s, selector) {
  const msgId = await s.page.locator(selector).getAttribute("data-id");
  const msg = await dbGet(`rooms/${s.roomHash}/messages/${msgId}`);
  return { msgId, msg, mediaId: msg?.media?.id };
}

const A = await join("Anna", "de", "10.0.0.61");
const B = await join("Burak", "tr", "10.0.0.62");
check("media key stored on join (IndexedDB)", await A.page.evaluate(async () => {
  const db = await new Promise((r, j) => { const q = indexedDB.open("askimchat"); q.onsuccess = () => r(q.result); q.onerror = j; });
  const key = await new Promise((r) => { const q = db.transaction("roomKeys").objectStore("roomKeys").getAll(); q.onsuccess = () => r(q.result[0]); });
  return key instanceof CryptoKey && key.extractable === false && key.algorithm.name === "AES-GCM";
}));

// ---- 1. camera opens; tap = photo; default = view once ---------------------------------------
await openCamera(A);
check("camera: gallery button left of the shutter", await A.page.evaluate(() => {
  const g = document.querySelector('[data-testid="camera-gallery"]').getBoundingClientRect();
  const s = document.querySelector('[data-testid="camera-shutter"]').getBoundingClientRect();
  return g.right < s.left && Math.abs(g.top + g.height / 2 - (s.top + s.height / 2)) < 4;
}));
check("camera: hint shown", (await A.page.textContent('[data-testid="camera"]')).includes("Halten für Video"));
await shot(A.page, "01-camera");
await press(A.page, 80);
await A.page.waitForSelector('[data-testid="media-preview"][data-kind="image"] [data-testid="preview-img"]', { timeout: 15_000 });
check("tap → photo preview", true);
check("preview: view once is the default", (await A.page.getAttribute('[data-testid="save-toggle"]', "aria-pressed")) === "false");
await shot(A.page, "02-preview-viewonce");
await A.page.click('[data-testid="save-toggle"]');
await shot(A.page, "03-preview-saved");
await A.page.click('[data-testid="save-toggle"]');
await A.page.click('[data-testid="preview-discard"]');
check("discard → back to the live camera", await A.page.isVisible('[data-testid="camera-shutter"]'));
await press(A.page, 80);
await A.page.waitForSelector('[data-testid="preview-img"]');
await sendPreview(A, false);
await A.page.waitForSelector(`${lastMine("viewonce-image", `[data-media-state="sent"]`)}`, { timeout: 15_000 });
const once = await mediaIdOf(A, lastMine("viewonce-image"));
check("view-once photo stored as media message (no text)", once.msg?.media?.viewOnce === true && once.msg?.text === undefined, JSON.stringify(once.msg?.media));
const onceChunk = await dbGet(`rooms/${A.roomHash}/chunks/${once.mediaId}/0`);
check("server only has ciphertext (iv.base64, no image header)", typeof onceChunk === "string" && /^[A-Za-z0-9_-]{16}\.[A-Za-z0-9+/=]+$/.test(onceChunk) && !onceChunk.includes("/9j/"));

// ---- 2. recipient opens it once ----------------------------------------------------------------
await B.page.waitForSelector(`${lastTheirs("viewonce-image", `[data-media-state="unopened"]`)}`, { timeout: 15_000 });
check("recipient: status 'tap to view' (Turkish)", (await B.page.textContent(`${lastTheirs("viewonce-image")} >> [data-testid="viewonce-status"]`)) === "Görmek için dokun");
await shot(B.page, "04-chat-recipient-unopened");
await B.page.click(`${lastTheirs("viewonce-image")} >> [data-testid="viewonce-open"]`);
await B.page.waitForSelector('[data-testid="media-viewer"] [data-testid="viewer-img"]', { timeout: 15_000 });
check("viewer shows the decrypted photo", await B.page.evaluate(() => document.querySelector('[data-testid="viewer-img"]').complete && document.querySelector('[data-testid="viewer-img"]').naturalWidth > 0));
await shot(B.page, "05-viewer-viewonce");
check("ciphertext deleted on open", (await dbGet(`rooms/${A.roomHash}/chunks/${once.mediaId}`)) === null && (await dbGet(`rooms/${A.roomHash}/blobs/${once.mediaId}`)) === null);
check("opened marker written", (await dbGet(`rooms/${A.roomHash}/views/${once.mediaId}`))?.by?.length > 8);
await B.page.click('[data-testid="viewer-close"]');
await B.page.waitForSelector(`${lastTheirs("viewonce-image", `[data-media-state="opened"]`)}`);
check("recipient: 'opened' after closing, cannot reopen", await B.page.isDisabled(`${lastTheirs("viewonce-image")} >> [data-testid="viewonce-open"]`));
await A.page.waitForSelector(`${lastMine("viewonce-image", `[data-media-state="opened"]`)}`, { timeout: 10_000 });
check("sender sees 'Geöffnet'", (await A.page.textContent(`${lastMine("viewonce-image")} >> [data-testid="viewonce-status"]`)) === "Geöffnet");

// ---- 3. photo saved in chat (front camera + ring flash) ----------------------------------------
await A.page.evaluate(() => localStorage.setItem("askimchat_camera_facing", "user"));
await openCamera(A);
check("front camera preview is mirrored", await A.page.evaluate(() => document.querySelector('[data-testid="camera-video"]').className.includes("-scale-x-100")));
check("flash available for the front camera (ring light)", await A.page.isVisible('[data-testid="camera-flash"]'));
await A.page.click('[data-testid="camera-flash"]');
check("flash toggled on", (await A.page.getAttribute('[data-testid="camera-flash"]', "aria-pressed")) === "true");
await press(A.page, 80);
await A.page.waitForSelector('[data-testid="camera-ring"]', { timeout: 3_000 }).then(() => check("ring light shown while taking the photo", true), () => check("ring light shown while taking the photo", false));
await A.page.waitForSelector('[data-testid="preview-img"]', { timeout: 15_000 });
await sendPreview(A, true);
await A.page.waitForSelector(`${lastMine("image", `[data-media-state="ready"]`)} >> [data-testid="media-img"]`, { timeout: 15_000 });
const saved = await mediaIdOf(A, lastMine("image"));
await B.page.waitForSelector(`${lastTheirs("image", `[data-media-state="ready"]`)} >> [data-testid="media-img"]`, { timeout: 20_000 });
check("saved photo shown inline for the recipient", await B.page.evaluate(() => [...document.querySelectorAll('[data-testid="media-img"]')].at(-1).naturalWidth > 0));
await B.page.click(`${lastTheirs("image")} >> [data-testid="media-img"]`);
await B.page.waitForSelector('[data-testid="viewer-img"]');
await B.page.click('[data-testid="viewer-close"]');
check("saved photo stays on the server after viewing", (await dbGet(`rooms/${A.roomHash}/blobs/${saved.mediaId}`))?.viewOnce === false);
check("saved photo cached encrypted on the device", await B.page.evaluate(async (id) => {
  const c = await caches.open("askimchat-media-v1");
  const r = (await c.keys()).find((k) => k.url.includes(id));
  return Boolean(r) && !(await (await c.match(r)).text()).startsWith("/9j/");
}, saved.mediaId));

// ---- 4. hold = video (front camera): always view once, played back mirrored ------------------
await openCamera(A);
await A.page.click('[data-testid="camera-flash"]'); // flash off again
await press(A.page, 2600);
await A.page.waitForSelector('[data-testid="media-preview"][data-kind="video"] [data-testid="preview-video"]', { timeout: 20_000 });
check("hold → video preview", true);
await A.page.waitForFunction(() => document.querySelector('[data-testid="preview-video"]').readyState >= 2, null, { timeout: 10_000 });
check("video preview: no 'save in chat' option, fixed view-once label", (await A.page.locator('[data-testid="save-toggle"]').count()) === 0 && (await A.page.isVisible('[data-testid="viewonce-fixed"]')));
check("front-camera video preview is mirrored", await A.page.evaluate(() => document.querySelector('[data-testid="preview-video"]').className.includes("-scale-x-100")));
await shot(A.page, "06-preview-video");
await sendPreview(A, false);
await A.page.waitForSelector(lastMine("viewonce-video"), { timeout: 20_000 });
const vid = await mediaIdOf(A, lastMine("viewonce-video"));
check("video message: view once, mirrored, duration ~2–3 s", vid.msg?.media?.viewOnce === true && vid.msg?.media?.mirror === true && vid.msg?.media?.dur >= 1.5 && vid.msg?.media?.dur <= 3.5, JSON.stringify(vid.msg?.media));
check("video blob stored as view once", (await dbGet(`rooms/${A.roomHash}/blobs/${vid.mediaId}`))?.viewOnce === true);
await B.page.waitForSelector(`${lastTheirs("viewonce-video", `[data-media-state="unopened"]`)}`, { timeout: 15_000 });
await B.page.click(`${lastTheirs("viewonce-video")} >> [data-testid="viewonce-open"]`);
await B.page.waitForFunction(() => { const v = document.querySelector('[data-testid="viewer-video"]'); return v && v.readyState >= 2 && v.videoWidth > 0; }, null, { timeout: 15_000 });
check("recipient plays the front-camera video mirrored", await B.page.evaluate(() => document.querySelector('[data-testid="viewer-video"]').className.includes("-scale-x-100")));
check("view-once video: no player controls", !(await B.page.evaluate(() => document.querySelector('[data-testid="viewer-video"]').controls)));
check("view-once video deleted on open", (await dbGet(`rooms/${A.roomHash}/chunks/${vid.mediaId}`)) === null);
await B.page.click('[data-testid="viewer-close"]');

// ---- 5. rear-camera video: not mirrored ---------------------------------------------------------
await A.page.evaluate(() => localStorage.setItem("askimchat_camera_facing", "environment"));
await openCamera(A);
await press(A.page, 1500);
await A.page.waitForSelector('[data-testid="preview-video"]', { timeout: 20_000 });
check("rear-camera video preview not mirrored", !(await A.page.evaluate(() => document.querySelector('[data-testid="preview-video"]').className.includes("-scale-x-100"))));
await sendPreview(A, false);
await A.page.waitForSelector(lastMine("viewonce-video", `[data-media-state="sent"]`), { timeout: 20_000 });
const onceVid = await mediaIdOf(A, lastMine("viewonce-video"));
check("rear-camera video message has no mirror flag", onceVid.msg?.media?.viewOnce === true && onceVid.msg?.media?.mirror === undefined, JSON.stringify(onceVid.msg?.media));
await B.page.waitForSelector(`${lastTheirs("viewonce-video", `[data-media-state="unopened"]`)}`, { timeout: 15_000 });
await B.page.click(`${lastTheirs("viewonce-video")} >> [data-testid="viewonce-open"]`);
await B.page.waitForFunction(() => document.querySelector('[data-testid="viewer-video"]')?.readyState >= 2, null, { timeout: 15_000 });
check("rear-camera video plays unmirrored", !(await B.page.evaluate(() => document.querySelector('[data-testid="viewer-video"]').className.includes("-scale-x-100"))));
await B.page.click('[data-testid="viewer-close"]');
await A.page.waitForSelector(`${lastMine("viewonce-video", `[data-media-state="opened"]`)}`, { timeout: 10_000 });
check("sender sees the video as opened", (await A.page.textContent(`${lastMine("viewonce-video")} >> [data-testid="viewonce-status"]`)) === "Geöffnet");

// ---- 6. replies: text reply to a photo, photo as reply --------------------------------------------
await B.page.locator(`${lastTheirs("image")} >> [data-testid="reply-button"]`).dispatchEvent("click"); // desktop button (hidden on touch)
check("reply bar quotes the photo", (await B.page.textContent('[data-testid="reply-bar-text"]')) === "📷 Fotoğraf");
await B.page.fill('[data-testid="composer-input"]', "Çok güzel");
await B.page.click('[data-testid="send-button"]');
await A.page.waitForSelector('[data-testid="message"][data-mine="0"]:has([data-testid="reply-quote"])', { timeout: 20_000 });
check("sender sees the reply quoting '📷 Foto'", (await A.page.textContent('[data-testid="message"][data-mine="0"] [data-testid="reply-quote-text"] >> nth=-1')) === "📷 Foto");
const replyMsg = Object.values(await dbGet(`rooms/${A.roomHash}/messages`)).find((m) => m.text === "Çok güzel");
check("stored reply references the photo by kind", replyMsg?.replyTo?.kind === "image" && replyMsg?.replyTo?.text === undefined, JSON.stringify(replyMsg?.replyTo));

await A.page.locator('[data-testid="message"][data-mine="0"]:has([data-testid="reply-quote"]) >> nth=-1 >> [data-testid="reply-button"]').dispatchEvent("click");
await openCamera(A);
await press(A.page, 80);
await A.page.waitForSelector('[data-testid="preview-img"]');
await sendPreview(A, true);
await A.page.waitForSelector(`${lastMine("image", `:has([data-testid="reply-quote"])`)}`, { timeout: 20_000 });
check("photo sent as a reply carries the quote", true);
check("reply bar cleared after sending media", !(await A.page.isVisible('[data-testid="reply-bar"]')));

// ---- 7. gallery: image accepted, oversized video rejected --------------------------------------
await openCamera(A);
const png = makePng(900, 600);
await A.page.setInputFiles('[data-testid="camera-file"]', { name: "pic.png", mimeType: "image/png", buffer: png });
await A.page.waitForSelector('[data-testid="preview-img"]', { timeout: 15_000 });
check("gallery photo → preview", true);
await sendPreview(A, true);
await B.page.waitForSelector(`${lastTheirs("image", `[data-media-state="ready"]`)} >> [data-testid="gallery-badge"]`, { timeout: 20_000 });
check("recipient sees the gallery badge (Turkish)", (await B.page.textContent(`${lastTheirs("image")} >> [data-testid="gallery-badge"]`)) === "Galeriden");
const galleryMsg = await dbGet(`rooms/${A.roomHash}/messages/${await B.page.locator(lastTheirs("image")).getAttribute("data-id")}`);
check("stored gallery photo carries gallery: true", galleryMsg?.media?.gallery === true, JSON.stringify(galleryMsg?.media));
await B.page.click(`${lastTheirs("image")} >> [data-testid="media-img"]`);
await B.page.waitForSelector('[data-testid="viewer-img"]');
check("viewer shows 'from gallery'", ((await B.page.textContent('[data-testid="gallery-label"]')) ?? "").includes("Galeriden"));
await B.page.click('[data-testid="viewer-close"]');
check("camera photos carry no gallery badge", (await A.page.locator('[data-testid="message"][data-kind="image"]:not(:has([data-testid="gallery-badge"]))').count()) > 0);
await openCamera(A);
await A.page.setInputFiles('[data-testid="camera-file"]', { name: "big.mp4", mimeType: "video/mp4", buffer: Buffer.alloc(9 * 1024 * 1024, 1) });
await A.page.waitForSelector('[data-testid="camera-msg"]', { timeout: 10_000 });
check("oversized gallery video rejected with a clear message", (await A.page.textContent('[data-testid="camera-msg"]')).includes("8 MB"));
await A.page.click('[data-testid="camera-close"]');
await shot(A.page, "07-chat-sender");
await B.page.evaluate(() => { const l = document.querySelector('[data-testid="message-list"]'); l.scrollTop = l.scrollHeight; });
await sleep(400);
await shot(B.page, "08-chat-recipient");

// ---- 8. device without key → unlock with the PIN ------------------------------------------------
await B.page.evaluate(() => new Promise((r) => { const q = indexedDB.deleteDatabase("askimchat"); q.onsuccess = q.onerror = q.onblocked = () => r(); }));
await B.page.reload();
await B.page.waitForSelector('[data-testid="chat-screen"]');
await B.page.waitForSelector(`${lastTheirs("image", `[data-media-state="locked"]`)}`, { timeout: 15_000 });
check("without key: saved photos are locked", true);
await B.page.click(`${lastTheirs("image")} >> [data-testid="media-locked"]`);
await B.page.fill('[data-testid="unlock-pin"]', "wrong-pin");
await B.page.click('[data-testid="unlock-submit"]');
await B.page.waitForSelector('[data-testid="unlock-sheet"] [role="alert"]');
check("wrong PIN rejected", true);
await B.page.fill('[data-testid="unlock-pin"]', pin);
await B.page.click('[data-testid="unlock-submit"]');
await B.page.waitForSelector(`${lastTheirs("image", `[data-media-state="ready"]`)}`, { timeout: 20_000 });
check("correct PIN → photos decrypt again", true);

check("A: no console errors", A.errors.length === 0, A.errors.join(" | "));
check("B: no console errors", B.errors.length === 0, B.errors.join(" | "));
if (shots) writeFileSync(`${shots}/room.txt`, `${room}\n`);
await browser.close();
console.log(failed ? `\n${failed} media check(s) FAILED` : "\nAll media checks passed");
process.exit(failed ? 1 : 0);
