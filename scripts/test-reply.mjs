// End-to-end test: reply to a message by swiping it (emulator + mock Gemini only).
// Usage: node scripts/test-reply.mjs [base-url] [screenshot-dir]
// Touch gestures are real touch events (DevTools protocol), so the browser's own
// scroll/gesture handling (touch-action) is exercised, not a JS shortcut.
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";

const { chromium, devices } = createRequire(import.meta.url)("playwright");
const base = (process.argv[2] ?? "http://localhost:3000").replace(/\/$/, "");
const shots = process.argv[3] ?? "reply-shots";
await mkdir(shots, { recursive: true });
const DB = "http://127.0.0.1:9000";
const NS = "demo-polyglot-default-rtdb";
const room = `reply-${Date.now().toString(36)}`;
const pin = `pin-${Math.random().toString(36).slice(2, 8)}`;

let failed = 0;
function check(name, cond, info = "") {
  if (!cond) failed++;
  console.log(`${cond ? "✓" : "✗"} ${name}${info ? ` (${info})` : ""}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const dbGet = async (path) => (await fetch(`${DB}/${path}.json?ns=${NS}`)).json();

const browser = await chromium.launch();

let deviceNo = 0;
async function join(name, lang, contextOptions) {
  // Each browser acts as its own device/IP (locally all share 127.0.0.1 and would share
  // the per-IP translation limit).
  const ctx = await browser.newContext({ ...contextOptions, extraHTTPHeaders: { "x-real-ip": `10.0.0.${++deviceNo}` } });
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
  await page.waitForSelector('[data-testid="chat-screen"]');
  s.cdp = await ctx.newCDPSession(page);
  s.roomHash = await page.evaluate(() => localStorage.getItem("polyglot_active"));
  s.deviceId = await page.evaluate(() => localStorage.getItem("polyglot_device_id"));
  return s;
}

/** Message row by its displayed (main) text. */
const row = (text) => `[data-testid="message"]:has([data-testid="message-text"]:text-is("${text}"))`;

async function waitText(s, text) {
  await s.page.waitForFunction(
    (t) => [...document.querySelectorAll('[data-testid="message-text"]')].some((e) => e.textContent === t),
    text,
    { timeout: 10_000 },
  );
}

/** Real touch drag: start in the middle of the element, move (dx, dy) in ~4 px steps like a
 *  finger does (the direction is decided within the first few pixels). */
async function drag(s, selector, dx, dy = 0, startAt = 0.5) {
  const box = await s.page.locator(selector).first().boundingBox();
  const x = box.x + box.width * startAt;
  const y = box.y + Math.min(box.height / 2, 30);
  const touch = (type, pts) => s.cdp.send("Input.dispatchTouchEvent", { type, touchPoints: pts });
  const n = Math.max(3, Math.ceil(Math.hypot(dx, dy) / 4));
  await touch("touchStart", [{ x, y }]);
  for (let i = 1; i <= n; i++) {
    await touch("touchMove", [{ x: x + (dx * i) / n, y: y + (dy * i) / n }]);
    await sleep(16);
  }
  await touch("touchEnd", []);
  await sleep(350);
}

async function send(s, text) {
  await s.page.fill('[data-testid="composer-input"]', text);
  await s.page.click('[data-testid="send-button"]');
  await waitText(s, text);
}

const replyBar = (s) => s.page.isVisible('[data-testid="reply-bar"]');
const barText = (s) => s.page.textContent('[data-testid="reply-bar"]');

const phone = devices["iPhone 15"] ?? devices["iPhone 14"];
const A = await join("Anna", "de", { ...phone });
const B = await join("Burak", "tr", { ...phone });

// ---- 1) Swipe gesture --------------------------------------------------------------------
const ORIGINAL = "Kommst du morgen zum Essen?";
await send(A, ORIGINAL);
await waitText(B, `[tr] ${ORIGINAL}`);
const sel = row(`[tr] ${ORIGINAL}`);

await drag(B, sel, 0, -160);
check("vertical swipe → no reply (normal scrolling)", !(await replyBar(B)));
await drag(B, sel, 30, 0);
check("short swipe → no reply", !(await replyBar(B)));
await drag(B, sel, -120, 0);
check("swipe left → no reply", !(await replyBar(B)));

await drag(B, sel, 130, 0);
check("swipe right → reply bar above the input", await replyBar(B));
check("bar shows sender + quoted text in the reader's language", (await barText(B)) === `Yanıtlanan: Anna[tr] ${ORIGINAL}`, await barText(B));
check("input focused (keyboard opens)", await B.page.evaluate(() => document.activeElement?.getAttribute("data-testid") === "composer-input"));
const transform = await B.page.$eval(`${sel} >> nth=0`, (el) => el.querySelector(".bubble-in")?.style.transform ?? "?");
check("bubble springs back after the swipe", transform === "", transform);

await B.page.click('[data-testid="reply-cancel"]');
check("✕ cancels the reply", !(await replyBar(B)));
await drag(B, sel, 130, 0);
check("swipe again → reply bar back", await replyBar(B));

// Fill the chat so the original scrolls out of view before the reply is sent.
for (let i = 1; i <= 25; i++) {
  await fetch(`${DB}/rooms/${A.roomHash}/messages.json?ns=${NS}`, {
    method: "POST",
    body: JSON.stringify({ sender: "Carl", senderId: "seeder-0001", text: `Zwischennachricht ${i}`, sourceLang: "de", timestamp: { ".sv": "timestamp" } }),
  });
}
await waitText(A, "Zwischennachricht 25");

// ---- 2) Sending the reply -----------------------------------------------------------------
const REPLY = "Evet, gelirim";
await send(B, REPLY);
check("reply bar cleared after sending", !(await replyBar(B)));
const quoteOf = (s, text) =>
  s.page.$eval(`${row(text)} >> nth=0`, (el) => {
    const q = el.querySelector('[data-testid="reply-quote"]');
    return q ? q.textContent : null;
  });
check("reply bubble (sender) quotes the original in the sender's language", (await quoteOf(B, REPLY)) === `Anna[tr] ${ORIGINAL}`, await quoteOf(B, REPLY));
await waitText(A, `[de] ${REPLY}`);
check("reply bubble (recipient) quotes it as own message, in German", (await quoteOf(A, `[de] ${REPLY}`)) === `Du${ORIGINAL}`, await quoteOf(A, `[de] ${REPLY}`));

const msgs = await dbGet(`rooms/${A.roomHash}/messages`);
const origId = Object.entries(msgs).find(([, m]) => m.text === ORIGINAL)[0];
const stored = Object.values(msgs).find((m) => m.text === REPLY);
check(
  "stored reference: id, sender, device, language, text",
  stored?.replyTo?.id === origId &&
    stored.replyTo.sender === "Anna" &&
    stored.replyTo.senderId === A.deviceId &&
    stored.replyTo.sourceLang === "de" &&
    stored.replyTo.text === ORIGINAL,
  JSON.stringify(stored?.replyTo),
);
await A.page.screenshot({ path: `${shots}/reply-recipient-de.png` });

// ---- 3) Tap the quote → jump to the original --------------------------------------------
const visible = (s, text) =>
  s.page.$eval(`${row(text)} >> nth=0`, (el) => {
    const list = document.querySelector('[data-testid="message-list"]').getBoundingClientRect();
    const r = el.getBoundingClientRect();
    return r.top >= list.top && r.bottom <= list.bottom;
  });
check("original is scrolled out of view", !(await visible(A, ORIGINAL)));
await A.page.click(`${row(`[de] ${REPLY}`)} [data-testid="reply-quote"]`);
const flashed = await A.page.waitForFunction(
  (t) => [...document.querySelectorAll('[data-testid="message"]')].find((m) => m.querySelector('[data-testid="message-text"]')?.textContent === t)?.classList.contains("reply-flash"),
  ORIGINAL,
  { timeout: 3000 },
).then(() => true, () => false);
check("tap on quote highlights the original", flashed);
await sleep(900);
check("…and scrolls it into view", await visible(A, ORIGINAL));

// ---- 4) Own messages, long messages, no accidental taps ----------------------------------
await B.page.click('[aria-label="En alta git"]').catch(() => undefined);
await sleep(500);
await drag(B, row(REPLY), 130, 0);
check("own message can be replied to (\"Sen\")", (await barText(B))?.startsWith("Yanıtlanan: Sen"), await barText(B));
await B.page.click('[data-testid="reply-cancel"]');

const LONG = `${"Das ist eine sehr lange Nachricht mit vielen Wörtern und Umlauten äöü 😀 ".repeat(5)}Ende.`;
await send(A, LONG);
await waitText(B, `[tr] ${LONG}`);
const expandedBefore = await B.page.$eval(`${row(`[tr] ${LONG}`)} >> nth=0`, (el) => el.querySelector("[aria-expanded]")?.getAttribute("aria-expanded"));
await drag(B, `${row(`[tr] ${LONG}`)} [aria-expanded]`, 130, 0, 0.2);
const expandedAfter = await B.page.$eval(`${row(`[tr] ${LONG}`)} >> nth=0`, (el) => el.querySelector("[aria-expanded]")?.getAttribute("aria-expanded"));
check("swipe starting on a button doesn't press it", expandedBefore === expandedAfter, `${expandedBefore} → ${expandedAfter}`);
check("swipe starting on a button still replies", await replyBar(B));
await send(B, "Tamam");
const longReply = Object.values(await dbGet(`rooms/${A.roomHash}/messages`)).find((m) => m.text === "Tamam");
check(
  "long quote stored as the first 120 characters (emoji intact, accepted by the rules)",
  longReply?.replyTo && Array.from(longReply.replyTo.text).length === 120 && LONG.startsWith(longReply.replyTo.text),
  String(longReply?.replyTo?.text.length),
);
check("quote in the bubble is clamped to two lines", await B.page.$eval(`${row("Tamam")} [data-testid="reply-quote-text"]`, (el) => getComputedStyle(el).webkitLineClamp === "2"));
await B.page.screenshot({ path: `${shots}/reply-sender-tr.png` });

// ---- 4b) Swipe angle vs. scrolling, quick flick -------------------------------------------
const listScroll = (s) => s.page.$eval('[data-testid="message-list"]', (el) => el.scrollTop);
/** Scrolls the list to its middle and returns a selector for a message row near the centre. */
async function midRow(s) {
  // The list sticks to the bottom while content grows (translations arriving) → wait until the
  // middle position holds before measuring.
  for (let i = 0; i < 20; i++) {
    const target = await s.page.$eval('[data-testid="message-list"]', (el) => (el.scrollTop = (el.scrollHeight - el.clientHeight) / 2));
    await sleep(300);
    if (Math.abs((await listScroll(s)) - target) < 2) break;
  }
  const id = await s.page.$eval('[data-testid="message-list"]', (el) => {
    const r = el.getBoundingClientRect();
    return document.elementFromPoint(r.left + 40, r.top + r.height / 2)?.closest('[data-testid="message"]')?.getAttribute("data-id");
  });
  return `[data-testid="message"][data-id="${id}"] .bubble-in`;
}
async function angled(s, deg, up = true, dist = 110) {
  const sel = await midRow(s);
  const before = await listScroll(s);
  const rad = (deg * Math.PI) / 180;
  await drag(s, sel, dist * Math.cos(rad), (up ? -1 : 1) * dist * Math.sin(rad), 0.15);
  return { reply: await replyBar(s), scrolled: Math.abs((await listScroll(s)) - before) };
}
for (const [deg, up] of [[45, true], [45, false], [30, true]]) {
  const g = await angled(B, deg, up);
  check(`diagonal swipe ${deg}° ${up ? "up" : "down"}-right → reply, list does not scroll`, g.reply && g.scrolled < 2, `scrolled ${g.scrolled}px`);
  if (g.reply) await B.page.click('[data-testid="reply-cancel"]');
}
for (const deg of [60, 75]) {
  const g = await angled(B, deg);
  check(`steep swipe ${deg}° → normal scrolling, no reply`, !g.reply && g.scrolled > 40, `scrolled ${g.scrolled}px`);
  if (g.reply) await B.page.click('[data-testid="reply-cancel"]');
}
// DevTools touch input is too slow for a flick → in-page touch events with real timing.
async function flick(s, dist, steps, interval) {
  const sel = await midRow(s);
  await s.page.$eval(sel, async (bubble, o) => {
    const row = bubble.closest('[data-testid="message"]');
    const b = bubble.getBoundingClientRect();
    const x = b.left + 20, y = b.top + b.height / 2;
    const mk = (cx, cy) => new Touch({ identifier: 7, target: row, clientX: cx, clientY: cy });
    const fire = (type, list, changed) => row.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, touches: list, targetTouches: list, changedTouches: changed }));
    fire("touchstart", [mk(x, y)], [mk(x, y)]);
    for (let i = 1; i <= o.steps; i++) {
      await new Promise((res) => setTimeout(res, o.interval));
      const p = mk(x + (o.dist * i) / o.steps, y - ((o.dist * i) / o.steps) * 0.3);
      fire("touchmove", [p], [p]);
    }
    fire("touchend", [], [mk(x + o.dist, y - o.dist * 0.3)]);
  }, { dist, steps, interval });
  await sleep(400);
  return replyBar(s);
}
check("quick flick (~32 px in ~40 ms) → reply", await flick(B, 32, 4, 10));
await B.page.click('[data-testid="reply-cancel"]').catch(() => undefined);
check("slow short drag (32 px in ~400 ms) → no reply", !(await flick(B, 32, 12, 33)));

// ---- 5) Desktop: hover button + Escape ----------------------------------------------------
const D = await join("Dora", "de", { viewport: { width: 1200, height: 800 } });
await waitText(D, `[de] ${REPLY}`).catch(async (e) => {
  console.log("  D sees:", JSON.stringify(await D.page.$$eval('[data-testid="message"]', (els) => els.slice(-6).map((m) => [m.getAttribute("data-translation"), m.querySelector('[data-testid="message-text"]')?.textContent?.slice(0, 40)]))));
  await D.page.screenshot({ path: `${shots}/desktop-debug.png` });
  throw e;
});
const dRow = `${row(`[de] ${REPLY}`)} >> nth=0`;
check("desktop: reply button hidden until hover", !(await D.page.isVisible(`${row(`[de] ${REPLY}`)} [data-testid="reply-button"]`)) || (await D.page.$eval(`${row(`[de] ${REPLY}`)} [data-testid="reply-button"]`, (b) => getComputedStyle(b).opacity)) === "0");
await D.page.hover(dRow);
await sleep(250);
await D.page.click(`${row(`[de] ${REPLY}`)} [data-testid="reply-button"]`);
check("desktop: hover button opens the reply", (await D.page.textContent('[data-testid="reply-bar"]'))?.startsWith("Antwort an Burak"), await D.page.textContent('[data-testid="reply-bar"]').catch(() => null));
await D.page.keyboard.press("Escape");
check("desktop: Escape cancels the reply", !(await D.page.isVisible('[data-testid="reply-bar"]')));
check("phones: no hover button visible", !(await B.page.isVisible('[data-testid="reply-button"]')));

const errors = [...A.errors, ...B.errors, ...D.errors];
check("no console errors", errors.length === 0, errors.slice(0, 3).join(" | "));
await browser.close();
console.log(failed ? `\n${failed} reply check(s) FAILED` : "\nAll reply checks passed");
process.exit(failed ? 1 : 0);
