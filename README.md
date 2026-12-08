<img src="public/icon-192.png" width="64" alt="PolyChat icon">

# PolyChat

**English** · [Deutsch](README.de.md)

**A real-time chat where everyone writes in their own language and reads everyone else's messages automatically translated.** Installable PWA with no account and no phone number: a room name and a PIN are all it takes.

**Live:** https://polyglot-chat-sf42.vercel.app

<p>
  <img src="docs/screenshots/chat-de.png" width="24%" alt="Chat as seen by the German-speaking participant">
  <img src="docs/screenshots/chat-tr.png" width="24%" alt="The same chat in Turkish">
  <img src="docs/screenshots/camera.png" width="24%" alt="Camera: tap for photo, hold for video, flash and camera switch">
  <img src="docs/screenshots/preview.png" width="24%" alt="Preview before sending: view once or save in chat">
</p>

## Highlights

- **Translation per reader:** every message shows up in each participant's own language (13 languages), including multilingual groups and push notifications.
- **Extra care for German ↔ Turkish:** full Turkish UI. Turkish typed without special characters ("nasilsin") and mixed German-Turkish sentences are understood. Forms of address and set phrases ("abi", "inşallah", "geçmiş olsun") keep their meaning. German bureaucratic terms are kept in brackets in Turkish, e.g. "Yabancılar Dairesi (Ausländeramt)".
- **Room + PIN instead of accounts:** the browser computes `SHA-256(room + PIN)`. The database never sees the room name or the PIN.
- **End-to-end encrypted photos and videos** with a Snapchat-style camera (tap = photo, hold = video, ring flash, gallery). View-once is enforced by the database rules, not just by the app.
- **Swipe to reply** with the quote shown in the reader's language.
- **€0 to run:** Firebase Spark, Gemini free tier, Vercel Hobby, no payment method on file.

## Architecture

```mermaid
flowchart LR
  A["Browser · Next.js PWA<br/>Web Crypto (AES-GCM, PBKDF2)"] -- "messages, encrypted media<br/>(security rules = access control)" --> DB[("Firebase<br/>Realtime Database")]
  A -- "/api/translate<br/>/api/push/notify" --> S["Vercel Functions<br/>(tokens, rate limits)"]
  S --> G["Gemini API"]
  S -- "Web Push (VAPID, RFC 8291)" --> P["Push services<br/>Apple · Google · Mozilla"]
  S -- "reads the message itself" --> DB
```

- **Client talks to the database directly, secured by rules:** clients write straight to the Realtime Database. The security rules validate every field (schema, server timestamps, append-only, no forged quotes, media only with matching metadata).
- **Translation is server-side only:** the Gemini key never leaves the server. Short-lived HMAC tokens, origin checks and rate limits per IP, per room and globally protect the free quota.
- **Push without Cloud Functions:** the sender triggers `/api/push/notify`. The server reads the message from the database itself, translates it per recipient and sends it end-to-end encrypted to the push services (known hosts only, SSRF protection).

## Tech stack

- Next.js 16 (App Router, TypeScript) · Tailwind CSS 4 · lucide-react
- Firebase Realtime Database (Spark plan, €0) for live messages
- Google Gemini (`gemini-3.5-flash-lite`, free tier) for translation, server-side only via `POST /api/translate`
  - `gemini-2.5-flash` is no longer available to newly created Google projects (HTTP 404, as of 12/2026). The fallback chain is therefore `gemini-3.5-flash-lite` → `gemini-flash-lite-latest` → `gemini-flash-latest`, overridable via `GEMINI_MODEL`.
- Web Push (VAPID, `web-push`) for new-message notifications, without Firebase Cloud Functions (those would require the Blaze plan)
- Hosted on Vercel (Hobby, €0)

## Quality assurance

Around 330 automated checks, run locally against the Firebase emulator, a Gemini mock and a simulated push service:

- **Security rules** (117 checks): schema, append-only, view-once, media metadata, forged quotes
- **API security:** origin, tokens, size limits, rate limits
- **Playwright E2E** with several browser sessions in different languages, real touch gestures and a fake camera (photo, video, view-once, decryption)
- **Push:** the test push service decrypts the real payloads and verifies the VAPID signature.

---

## 📱 Install the app (one tap)

**iPhone / iPad (Safari):**
1. Open the link in **Safari**.
2. Tap **Share** at the bottom (square with an arrow pointing up).
3. Choose **"Add to Home Screen"**, then **Add**.

The app then starts full screen like a native app.

**Android (Chrome):**
1. Open the link in **Chrome**.
2. Tap **"Install"** in the app banner, or menu **⋮ → "Install app"**.

**Chatting:** enter your name, a room name, a room PIN and your language. Everyone who enters the same room name and PIN ends up in the same chat. Case and special characters in the room name don't matter ("Ayşe İzmir" = "ayse izmir", whether typed on a Turkish or German keyboard). The PIN has to match exactly. 🔗 in the header copies an invite link (`?room=…`). **Share the PIN separately**, it is never part of the link.

---

## 🔔 Notifications (push)

New messages appear as notifications on the lock screen: sender as the title, text **translated into your language**.

- **Android (Chrome) / desktop:** tap **"Enable"** in the banner at the top of the chat and allow notifications.
- **iPhone / iPad:** only works in the installed app (iOS/iPadOS 16.4 or later). Add it to the home screen first, open it from there, then tap **"Enable"** and allow.
- While the chat is open on screen you get no notification, only the sound.
- 🔔 in the header **mutes** this device: no sounds and no notifications.
- **Leaving the room** stops notifications for that room on this device.
- Declined by mistake? Allow notifications for the app in the browser or iOS settings.

---

## ↩️ Replying to messages

- **Phone:** **swipe a message to the right**. It is highlighted above the input field and the keyboard opens. ✕ or Escape cancels.
- **Desktop:** hover over the message and click ↩.
- The sent reply shows the quote (sender + start of the text) at the top of the bubble, always **in the reader's language**. Tapping the quote jumps to the original message and briefly highlights it.
- The swipe may be diagonal (up to about 50°, the natural thumb arc). Anything steeper scrolls normally. A short, quick flick also triggers a reply.

---

## 📷 Photos & videos (end-to-end encrypted)

- **Capture:** the camera icon left of the input field opens the camera directly. **Tap** = photo, **press and hold** = video (max. 30 s, a ring shows the remaining time).
- **Top bar:** close, flash, switch camera. The front-camera flash is a bright ring around the screen (for photos and for the whole video recording). The rear-camera flash only appears if the browser exposes the torch (usually not on iPhone).
- **Gallery:** the icon left of the shutter opens the device gallery. Photos are downscaled. Videos are not re-encoded, so the limit is 8 MB and 30 s.
- **View once (default):** when opened, the media is decrypted, deleted from the server and only then shown. The sender sees "Opened". Unopened view-once media is deleted after 30 days (by the first device that opens the room after that).
- **"Save in chat"** is available for photos only. **Videos are always view-once** (storage: the free database has 1 GB). This is enforced by the rules, not just by the app.
- Front-camera videos play **mirrored**, matching the preview and the photos.
- **Encryption:** the key is derived from room name + PIN when joining (PBKDF2-SHA256, 600,000 iterations, AES-GCM-256, stored non-extractable in IndexedDB). Firebase only holds ciphertext in 512 KiB chunks. Saved photos are cached on the device encrypted and decrypted in memory only.

---

## 🔐 Credentials

| Variable | Where to set | Secret? | Purpose |
|---|---|---|---|
| `NEXT_PUBLIC_FIREBASE_API_KEY` | Vercel → Settings → Environment Variables | no (public by design) | Firebase web config |
| `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN` | Vercel | no | Firebase web config |
| `NEXT_PUBLIC_FIREBASE_DATABASE_URL` | Vercel | no | Realtime Database URL |
| `NEXT_PUBLIC_FIREBASE_PROJECT_ID` | Vercel | no | Firebase web config |
| `NEXT_PUBLIC_FIREBASE_APP_ID` | Vercel | no | Firebase web config |
| **`GEMINI_API_KEY`** | Vercel (mark as **Sensitive**) | **yes** | Translation, server-side only |
| **`APP_SECRET`** | Vercel (**Sensitive**) | **yes** | Signs short-lived API tokens, hashes IPs |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY` | Vercel | no (public by design) | Web Push: public server key |
| **`VAPID_PRIVATE_KEY`** | Vercel (**Sensitive**) | **yes** | Web Push: signs push messages, server-side only |
| `VAPID_SUBJECT` | optional | no | Contact URL for push services, defaults to the production URL |
| `GEMINI_MODEL` | optional | no | Defaults to `gemini-3.5-flash-lite` |
| `ALLOWED_ORIGINS` | optional | no | Additional allowed origins (custom domain) |

Rules:
- **Never** prefix secrets with `NEXT_PUBLIC_`, otherwise they end up in the browser bundle.
- The Firebase web config is **not** a secret. Protection comes from the security rules (`database.rules.json`).
- **Rotating the key:** create a new key in [AI Studio](https://aistudio.google.com/apikey) and replace `GEMINI_API_KEY` in Vercel. Then run *Deployments → Redeploy* and delete the old key in AI Studio. `APP_SECRET` can be reset at any time (`openssl rand -hex 32`). Open clients fetch a new token automatically.
- **Generating/rotating VAPID keys:** `npx web-push generate-vapid-keys`, set both values in Vercel (the private one as *Sensitive*), redeploy. Existing subscriptions no longer match; the app detects this the next time it opens and re-registers the device automatically.
- Locally the values live in `.env.local` (git-ignored). Use `.env.example` as a template.

---

## 🚀 Setup from scratch (all free tier, no credit card)

1. **Firebase:** [console.firebase.google.com](https://console.firebase.google.com). Create a project, then *Build → Realtime Database → Create database* (e.g. `europe-west1`, **locked mode**).
2. **Rules:** paste the contents of [`database.rules.json`](database.rules.json) into the *Rules* tab and **Publish**. Or via CLI: `npx firebase-tools deploy --only database --project <id>`.
3. **Web app:** register a web app under *Project settings → Your apps → Web (`</>`)* and copy the `firebaseConfig` values.
4. **Gemini key:** [aistudio.google.com/apikey](https://aistudio.google.com/apikey) → *Create API key*. Alternatively create an API key in the Google Cloud Console of the Firebase project, restricted to the "Generative Language API". That is how this project is set up.
5. **Vercel:** import the repo or run `npx vercel --prod`, and set all variables from the table. Redeploy after changing variables.

---

## 🛡️ Security (overview)

- **Rooms:** the browser computes `roomHash = SHA-256(room name + PIN)` with Web Crypto. Firebase only contains `rooms/{roomHash}/…` with `messages`, `push` (push subscriptions per device), `presence` (device currently has the chat open) and `notified` (one-time marker per message). Room name and PIN are never stored or transmitted.
- **Firebase rules:** reading and writing `/` and `/rooms` is forbidden, so rooms cannot be listed. Access is only possible to `rooms/<64-hex>/messages`. The schema is strictly validated: `sender` 1–30, `text` 1–1500, `sourceLang` from an allowlist, server timestamps. Messages are append-only; overwriting and deleting are impossible. Replies (`replyTo`) are checked against the quoted message: it must exist in the same room, sender, device ID and language must match, and the quoted text (max. 300 characters) must be the beginning of the original text. Forged quotes are therefore impossible.
- **`/api/translate`:** checks run in this order:
  1. Origin/Referer + `Sec-Fetch-Site` → 403
  2. JSON required → 415, size limit → 413
  3. IP rate limit 30/min → 429
  4. Strict validation (text 1–1500 characters, languages from an allowlist only, against prompt injection) → 400
  5. HMAC token from `/api/token` → 401
  6. Room limit 60/min and global limit → 429
- **`/api/push/notify`:** same chain as above (origin, JSON, size, IP limit, validation, token, room limit). In addition:
  - The server reads the message from the database itself, so the client cannot inject text. Only messages from the last 2 minutes trigger notifications.
  - At most one notification round per message (one-time marker, protected by the rules).
  - Push targets are restricted to known push services (Google, Apple, Mozilla, Microsoft). The server never calls any other address (SSRF protection).
  - Content is end-to-end encrypted for the device (aes128gcm, RFC 8291). Google and Apple only see encrypted data. Expired subscriptions (404/410) are removed automatically.
- **Photos/videos:** end-to-end encrypted (see above). The rules allow each media chunk to be written only once, metadata only after the first chunk, deletion only for view-once media, and a message only with matching metadata (kind, view-once, size, video length ≤ 31 s). Each chunk is bound to room, media, kind and position via AAD. Notifications only show "📷 Photo" / "🎥 Video".
- **XSS:** messages are rendered as text only (no `dangerouslySetInnerHTML`), plus CSP, `X-Frame-Options: DENY` and `nosniff`.
- **Service worker:** caches only the app shell. `/api/*` and Firebase traffic are **never** cached. Push messages are always shown as a notification (required on iOS).

### Known limitations
- Text messages are stored in plain text in Firebase (photos and videos are end-to-end encrypted). Anyone who knows the room name **and** PIN can read along and decrypt media, so use a strong PIN.
- **View once** does not prevent screenshots or screen recordings. In rooms with more than two people, the first person to open the media uses it up.
- iPhone gallery videos (HEVC) don't play on some Android devices.
- The in-memory rate limit applies per serverless instance. The hard limit is the Gemini quota itself.
- Gemini free-tier quotas are limited. On 429/503/404 the fallback models kick in automatically; otherwise the app shows the original with a notice and "Retry".
- Rooms never close and messages are kept permanently. On open the app loads the last 200 messages; older ones load page by page when scrolling up.
- **Notifications:** the message text is visible on the lock screen if the device settings allow it. If the app is killed abruptly, the chat may count as "open" for up to about 35 seconds, and no notification arrives in that window. If you write from a second device yourself, your other device gets the notification too.
- **Remember the room name and PIN!** Without both, the history cannot be recovered; there is no "forgot PIN" flow.
- **Costs:** no payment method is attached to the projects (Google: `billingEnabled: false`, Firebase Spark, Vercel Hobby). Abuse therefore cannot cost money. At most it can use up the free quota, in which case the app shows the originals until the reset.

---

## 🧑‍💻 Local development & tests

```bash
npm install
cp .env.example .env.local   # fill in the values
npm run dev
```

Tests (also run without real keys, against the emulator and a Gemini mock):

```bash
# Firebase emulator (requires Java) + load rules
npx firebase-tools emulators:start --only database --project demo-polyglot
node scripts/test-rules.mjs http://127.0.0.1:9000 demo-polyglot-default-rtdb

# Gemini mock + production build against the emulator
node scripts/mock-gemini.mjs 9999 &
NEXT_PUBLIC_FIREBASE_DATABASE_URL=https://demo-polyglot-default-rtdb.firebaseio.com \
NEXT_PUBLIC_FIREBASE_EMULATOR_HOST=127.0.0.1:9000 \
GEMINI_API_KEY=test GEMINI_API_BASE=http://127.0.0.1:9999 APP_SECRET=$(openssl rand -hex 32) \
  sh -c 'npm run build && npm start'

node scripts/test-api.mjs http://localhost:3000 --expect-translation --rate-limit   # PWA + API security
node scripts/e2e.mjs http://localhost:3000                                          # 3 browser sessions DE/DE/TR (needs playwright)
node scripts/test-reply.mjs http://localhost:3000                                   # swipe to reply (real touch events), quote, jump
node scripts/test-media.mjs http://localhost:3000                                   # camera (fake camera), photo/video, view-once, encryption, unlock
node scripts/test-rules.mjs https://<your-db>.firebasedatabase.app                  # rules against the live DB
```

Push test (local, with a simulated push service; decrypts the real push messages and verifies the VAPID signature):

```bash
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 7 \
  -keyout key.pem -out cert.pem -subj /CN=localhost -addext subjectAltName=DNS:localhost
node scripts/mock-push.mjs cert.pem key.pem 9998 &
# Build/start as above, plus test keys from `npx web-push generate-vapid-keys`:
#   NEXT_PUBLIC_VAPID_PUBLIC_KEY=… VAPID_PRIVATE_KEY=… VAPID_SUBJECT=https://polychat.test
#   PUSH_TEST_ENDPOINT_HOST=localhost:9998 NODE_EXTRA_CA_CERTS=cert.pem
NODE_EXTRA_CA_CERTS=cert.pem NEXT_PUBLIC_VAPID_PUBLIC_KEY=… VAPID_SUBJECT=https://polychat.test \
  node scripts/test-push.mjs http://localhost:3000
```

`PUSH_TEST_ENDPOINT_HOST` only takes effect outside Vercel.

Regenerate the icons: `npm run icons`.

## License

[MIT](LICENSE)
