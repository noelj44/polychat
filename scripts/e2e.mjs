// End-to-end test: 3 parallel mobile browser sessions in one room (A: de, C: de, B: tr).
// German ↔ Turkish is the primary language pair; B later switches tr → en.
// Usage: node scripts/e2e.mjs <base-url> [screenshot-dir]
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";

// Resolved via require so a globally installed Playwright (NODE_PATH) works too.
const { chromium, devices } = createRequire(import.meta.url)("playwright");

const base = (process.argv[2] ?? "http://localhost:3000").replace(/\/$/, "");
const shots = process.argv[3] ?? "e2e-shots";
await mkdir(shots, { recursive: true });

const device = devices["iPhone 15"] ?? devices["iPhone 14"];
const room = `e2e-${Date.now().toString(36)}`;
const pin = `pin-${Math.random().toString(36).slice(2, 8)}`;

let failed = 0;
function check(name, cond, info = "") {
  if (!cond) failed++;
  console.log(`${cond ? "✓" : "✗"} ${name}${info ? ` (${info})` : ""}`);
}

// In sandboxed CI/cloud environments outbound traffic may have to go through HTTPS_PROXY.
const isLocal = /localhost|127\.0\.0\.1/.test(base);
const proxy = !isLocal && process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY } : undefined;
const browser = await chromium.launch(proxy ? { proxy } : {});

async function session(label, name, lang, { shot } = {}) {
  const ctx = await browser.newContext({ ...device, permissions: ["clipboard-read", "clipboard-write"] });
  const page = await ctx.newPage();
  const s = { label, ctx, page, errors: [], apiCalls: 0 };
  page.on("console", (m) => m.type() === "error" && s.errors.push(m.text()));
  page.on("pageerror", (e) => s.errors.push(e.message));
  page.on("request", (r) => r.url().includes("/api/translate") && s.apiCalls++);
  page.on("dialog", (d) => d.accept());
  await page.goto(`${base}/?room=${encodeURIComponent(room)}`);
  await page.waitForSelector("#name");
  check(`${label}: invite link pre-fills room name`, (await page.inputValue("#room")) === room);
  await page.fill("#name", name);
  await page.fill("#pin", pin);
  await page.selectOption("#lang", lang);
  if (shot) await page.screenshot({ path: `${shots}/${shot}` });
  await page.click('button[type="submit"]');
  await page.waitForSelector('[data-testid="chat-screen"]');
  await page.waitForFunction(() => !document.querySelector('[data-testid="message-list"] .animate-spin'));
  return s;
}

async function sendMessage(s, text) {
  await s.page.fill('[data-testid="composer-input"]', text);
  await s.page.click('[data-testid="send-button"]');
}

async function waitForText(s, text, timeout = 10_000) {
  const start = Date.now();
  await s.page.waitForFunction(
    (t) => [...document.querySelectorAll('[data-testid="message"]')].some((m) => m.textContent.includes(t)),
    text,
    { timeout, polling: 25 },
  );
  return Date.now() - start;
}

async function messageState(s, originalText) {
  return s.page.evaluate((t) => {
    const el = [...document.querySelectorAll('[data-testid="message"]')].find((m) => m.textContent.includes(t));
    if (!el) return null;
    return {
      state: el.getAttribute("data-translation"),
      main: el.querySelector('[data-testid="message-text"]')?.textContent ?? null,
      original: el.querySelector('[data-testid="message-original"]')?.textContent ?? null,
    };
  }, originalText);
}

async function waitTranslated(s, originalText, timeout = 20_000) {
  await s.page.waitForFunction(
    (t) => {
      const el = [...document.querySelectorAll('[data-testid="message"]')].find((m) => m.textContent.includes(t));
      const st = el?.getAttribute("data-translation");
      return st === "done" || st === "error";
    },
    originalText,
    { timeout },
  );
  return messageState(s, originalText);
}

async function layoutCheck(s, name) {
  const r = await s.page.evaluate(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const rect = (sel) => document.querySelector(sel)?.getBoundingClientRect();
    const header = rect("header");
    const list = rect('[data-testid="message-list"]');
    const composer = rect("form.composer");
    const wide = [...document.querySelectorAll("body *")].filter((el) => el.getBoundingClientRect().right > vw + 1);
    return {
      vw,
      scrollW: document.documentElement.scrollWidth,
      bodyScrollW: document.body.scrollWidth,
      wide: wide.slice(0, 3).map((e) => e.tagName + "." + (e.className?.toString?.() ?? "").slice(0, 40)),
      ok:
        !header ||
        (header.top >= 0 && header.bottom <= list.top + 0.5 && list.bottom <= composer.top + 0.5 && composer.bottom <= vh + 0.5),
    };
  });
  check(
    `${s.label}: ${name} – no horizontal scroll at ${r.vw}px`,
    r.scrollW <= r.vw && r.bodyScrollW <= r.vw && r.wide.length === 0,
    `scrollWidth ${r.scrollW}${r.wide.length ? `, overflow: ${r.wide.join(", ")}` : ""}`,
  );
  check(`${s.label}: ${name} – header/list/composer don't overlap & fit viewport`, r.ok);
}

// ---------------------------------------------------------------- run
const A = await session("A(de)", "Anna", "de", { shot: "01-join-A.png" });
const C = await session("C(de)", "Carl", "de");
const B = await session("B(tr)", "Burak", "tr");
const trUi = await B.page.getAttribute('[data-testid="composer-input"]', "placeholder");
check("B (tr) gets the Turkish UI", trUi === "Mesaj", String(trUi));
await layoutCheck(A, "empty chat");

// 1) German message from A → B (tr) gets a translation, C (de) gets no API call
const deText = "Hallo zusammen! Wie geht es euch heute?";
const before = { A: A.apiCalls, C: C.apiCalls };
await sendMessage(A, deText);
const [latB, latC] = await Promise.all([waitForText(B, deText), waitForText(C, deText)]);
check("realtime: B receives A's message < 2 s", latB < 2000, `${latB} ms`);
check("realtime: C receives A's message < 2 s", latC < 2000, `${latC} ms`);
const bState = await waitTranslated(B, deText);
check(
  "B (tr) sees A's message translated to Turkish",
  bState?.state === "done" && Boolean(bState.main) && bState.main !== deText,
  JSON.stringify(bState?.main),
);
check("B sees original below translation with language tag", (bState?.original ?? "").includes(deText) && /de/i.test(bState.original));
const cState = await messageState(C, deText);
check("C (de) shows original, no translation needed", cState?.state === "none" && cState.main === deText);
check("same language → no API call (C)", C.apiCalls === before.C, `${C.apiCalls - before.C} calls`);
check("own message → no API call (A)", A.apiCalls === before.A, `${A.apiCalls - before.A} calls`);

// 2) Turkish reply from B (typed without special characters) → A (de) sees German
const trText = "Tesekkurler canim! Yarin istasyonda gorusuruz 🚉";
await sendMessage(B, trText);
const latA = await waitForText(A, trText);
check("realtime: A receives B's reply < 2 s", latA < 2000, `${latA} ms`);
const aState = await waitTranslated(A, trText);
check("A (de) sees B's Turkish reply translated", aState?.state === "done" && Boolean(aState.main) && aState.main !== trText, JSON.stringify(aState?.main));

// 3) Long unbroken text must not cause horizontal scrolling
await sendMessage(A, "https://example.com/" + "sehr-langer-pfad-ohne-leerzeichen-".repeat(8));
await waitForText(B, "sehr-langer-pfad");
await waitTranslated(B, "sehr-langer-pfad");
await B.page.waitForTimeout(400);
await layoutCheck(A, "chat with long message");
await layoutCheck(B, "chat with long message");
await A.page.screenshot({ path: `${shots}/02-chat-A-de.png` });
await B.page.screenshot({ path: `${shots}/03-chat-B-tr.png` });

// 4) Reload B → translations come from localStorage, 0 API calls
const cachedKeys = await B.page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("cache_")));
check("translation cache keys cache_{id}_{lang} written", cachedKeys.length >= 2 && cachedKeys.every((k) => /^cache_.+_tr$/.test(k)), cachedKeys.join(", "));
B.apiCalls = 0;
await B.page.reload();
await B.page.waitForSelector('[data-testid="chat-screen"]');
await waitForText(B, deText);
await B.page.waitForTimeout(1200);
const reloaded = await messageState(B, deText);
check("after reload: session restored + translation shown from cache", reloaded?.state === "done", reloaded?.state);
check("after reload: 0 calls to /api/translate", B.apiCalls === 0, `${B.apiCalls} calls`);

// 5) Service worker active & controlling after reload
const sw = await B.page.evaluate(async () => {
  const reg = await navigator.serviceWorker?.ready;
  return { active: Boolean(reg?.active), controlled: Boolean(navigator.serviceWorker?.controller) };
});
check("service worker active and controlling the page", sw.active && sw.controlled, JSON.stringify(sw));

// 6) Change target language live (B: tr → en)
await B.page.selectOption('header select', "en");
const enState = await waitTranslated(B, deText);
check("live language switch re-translates (B → en)", enState?.state === "done" && enState.main !== bState.main, JSON.stringify(enState?.main));
await B.page.screenshot({ path: `${shots}/04-chat-B-en.png` });

// 7) Header actions: invite link + toast, mute toggle
await A.page.click('[data-testid="copy-invite"]');
const toast = await A.page.waitForSelector('[data-testid="toast"]', { timeout: 3000 }).catch(() => null);
const clip = await A.page.evaluate(() => navigator.clipboard.readText()).catch(() => "");
check("invite link copied + toast shown", Boolean(toast) && clip.includes(`?room=${encodeURIComponent(room)}`), clip);
const muteBefore = await A.page.getAttribute('[data-testid="mute-toggle"]', "aria-label");
await A.page.click('[data-testid="mute-toggle"]');
const muteAfter = await A.page.getAttribute('[data-testid="mute-toggle"]', "aria-label");
check("mute toggle switches state", muteBefore !== muteAfter, `${muteBefore} → ${muteAfter}`);

// 8) XSS: HTML is rendered as plain text
await sendMessage(A, '<img src=x onerror="window.__xss=1"><b>bold</b>');
await waitForText(C, "<b>bold</b>");
const xss = await C.page.evaluate(() => ({ fired: Boolean(window.__xss), imgs: document.querySelectorAll('[data-testid="message"] img').length }));
check("XSS payload rendered as text (no <img>, no script)", !xss.fired && xss.imgs === 0);

// 9) Leave room → back to the chat list, room removed from it
await C.page.click('[data-testid="leave"]');
await C.page.waitForSelector('[data-testid="chat-list"]');
const stored = await C.page.evaluate(() => ({ rooms: localStorage.getItem("polyglot_rooms"), active: localStorage.getItem("polyglot_active") }));
check("leave room removes it from the chat list", stored.active === null && JSON.parse(stored.rooms ?? "[]").length === 0, JSON.stringify(stored));

for (const s of [A, B, C]) {
  const relevant = s.errors.filter((e) => !/favicon/i.test(e));
  check(`${s.label}: no console errors / CSP violations`, relevant.length === 0, relevant.slice(0, 3).join(" | "));
}

await browser.close();
console.log(failed ? `\n${failed} E2E check(s) FAILED` : "\nAll E2E checks passed");
process.exit(failed ? 1 : 0);
