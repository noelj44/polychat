# AşkımChat 💬🇹🇷

Echtzeit-Chat als installierbare PWA (Icon: türkische Flagge). Jeder schreibt in seiner Sprache, alle anderen lesen automatisch übersetzt. Technischer Projektname: `polyglot-chat`.

**Live:** https://polyglot-chat-sf42.vercel.app

**Schwerpunkt Deutsch ↔ Türkisch:** eigene türkische Oberfläche. Türkisch ohne Sonderzeichen („nasilsin“) und deutsch-türkisch gemischte Sätze werden verstanden. Anreden und Redewendungen („abi“, „inşallah“, „geçmiş olsun“) bleiben sinngemäß erhalten. Deutsche Behördenbegriffe stehen im Türkischen zusätzlich in Klammern, z. B. „Yabancılar Dairesi (Ausländeramt)“.

- Next.js 16 (App Router, TypeScript) · Tailwind CSS 4 · lucide-react
- Firebase Realtime Database (Spark-Tarif, 0 €) für Live-Nachrichten
- Google Gemini (`gemini-3.5-flash-lite`, Free Tier) für die Übersetzung, ausschließlich serverseitig über `POST /api/translate`
  - `gemini-2.5-flash` ist für neu angelegte Google-Projekte nicht mehr verfügbar (HTTP 404, Stand 12/2026). Daher gilt die Kette `gemini-3.5-flash-lite` → `gemini-flash-lite-latest` → `gemini-flash-latest`, per `GEMINI_MODEL` überschreibbar.
- Hosting auf Vercel (Hobby, 0 €)

---

## 📱 App installieren (1 Klick)

**iPhone / iPad (Safari):**
1. Link in **Safari** öffnen.
2. Unten auf **Teilen** tippen (Quadrat mit Pfeil nach oben).
3. **„Zum Home-Bildschirm“** wählen, dann **Hinzufügen**.

Die App startet dann im Vollbild wie eine native App.

> 🇹🇷 **Türkçe:** iPhone: bağlantıyı **Safari**’de aç → **Paylaş** → **“Ana Ekrana Ekle”** → **Ekle**. Android: bağlantıyı **Chrome**’da aç → **“Yükle”** veya menü **⋮ → “Uygulamayı yükle”**.

**Android (Chrome):**
1. Link in **Chrome** öffnen.
2. Auf **„Installieren“** im App-Banner tippen, oder Menü **⋮ → „App installieren“**.

**Chatten:** Name, Raum-Name, Raum-PIN und Sprache eingeben. Wer denselben Raum-Namen und dieselbe PIN eingibt, landet im selben Chat. Beim Raum-Namen spielen Groß-/Kleinschreibung und Sonderzeichen keine Rolle („Ayşe İzmir“ = „ayse izmir“, egal ob türkische oder deutsche Tastatur). Die PIN muss exakt stimmen. Über 🔗 in der Kopfzeile kopierst du einen Einladungslink (`?room=…`). **Die PIN teilst du separat mit**, sie steht nie im Link.

---

## 🔐 Zugangsdaten-Verwaltung

| Variable | Wo setzen | Geheim? | Zweck |
|---|---|---|---|
| `NEXT_PUBLIC_FIREBASE_API_KEY` | Vercel → Settings → Environment Variables | nein (öffentlich by design) | Firebase-Web-Config |
| `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN` | Vercel | nein | Firebase-Web-Config |
| `NEXT_PUBLIC_FIREBASE_DATABASE_URL` | Vercel | nein | URL der Realtime Database |
| `NEXT_PUBLIC_FIREBASE_PROJECT_ID` | Vercel | nein | Firebase-Web-Config |
| `NEXT_PUBLIC_FIREBASE_APP_ID` | Vercel | nein | Firebase-Web-Config |
| **`GEMINI_API_KEY`** | Vercel (als **Sensitive** markieren) | **ja** | Übersetzung, nur serverseitig |
| **`APP_SECRET`** | Vercel (**Sensitive**) | **ja** | Signiert kurzlebige API-Tokens, hasht IPs |
| `GEMINI_MODEL` | optional | nein | Standard `gemini-3.5-flash-lite` |
| `ALLOWED_ORIGINS` | optional | nein | Zusätzliche erlaubte Origins (eigene Domain) |

Regeln:
- Geheimnisse **nie** mit `NEXT_PUBLIC_` benennen, sonst landen sie im Browser-Bundle.
- Die Firebase-Web-Config ist **kein** Geheimnis. Den Schutz übernehmen die Security Rules (`database.rules.json`).
- **Key rotieren:** In [AI Studio](https://aistudio.google.com/apikey) einen neuen Key erstellen und in Vercel bei `GEMINI_API_KEY` ersetzen. Danach *Deployments → Redeploy* ausführen und den alten Key in AI Studio löschen. `APP_SECRET` kann jederzeit neu gesetzt werden (`openssl rand -hex 32`). Offene Clients holen sich automatisch ein neues Token.
- Lokal liegen die Werte in `.env.local` (git-ignoriert). Als Vorlage dient `.env.example`.

---

## 🚀 Einrichtung von Null (alles Free-Tier, keine Kreditkarte)

1. **Firebase:** [console.firebase.google.com](https://console.firebase.google.com). Projekt anlegen, dann *Build → Realtime Database → Datenbank erstellen* (z. B. `europe-west1`, **gesperrter Modus**).
2. **Rules:** Im Tab *Regeln* den Inhalt von [`database.rules.json`](database.rules.json) einfügen und **Veröffentlichen**. Alternativ per CLI: `npx firebase-tools deploy --only database --project <id>`.
3. **Web-App:** Unter *Projekteinstellungen → Meine Apps → Web (`</>`)* eine Web-App registrieren und die `firebaseConfig`-Werte übernehmen.
4. **Gemini-Key:** [aistudio.google.com/apikey](https://aistudio.google.com/apikey) → *Create API key*. Alternativ legst du in der Google Cloud Console des Firebase-Projekts einen API-Key an, beschränkt auf die „Generative Language API“. So ist dieses Projekt eingerichtet.
5. **Vercel:** Repo importieren oder `npx vercel --prod` ausführen und alle Variablen aus der Tabelle setzen. Nach Änderungen an Variablen neu deployen.

---

## 🛡️ Sicherheit (Kurzüberblick)

- **Räume:** Der Browser berechnet `roomHash = SHA-256(Raum-Name + PIN)` per Web Crypto. In Firebase existiert nur `rooms/{roomHash}/messages`. Name und PIN werden nie gespeichert oder übertragen.
- **Firebase-Rules:** Lesen und Schreiben auf `/` und `/rooms` ist verboten, Räume lassen sich also nicht auflisten. Zugriff gibt es nur auf `rooms/<64-hex>/messages`. Das Schema wird strikt validiert: `sender` 1–30, `text` 1–1500, `sourceLang` aus der Whitelist, Server-Zeitstempel. Nachrichten sind append-only, Überschreiben und Löschen ist unmöglich.
- **`/api/translate`:** Die Prüfungen laufen in dieser Reihenfolge:
  1. Origin/Referer + `Sec-Fetch-Site` → 403
  2. JSON-Pflicht → 415, Größenlimit → 413
  3. IP-Rate-Limit 30/min → 429
  4. Strikte Validierung (Text 1–1500 Zeichen, Sprachen nur aus der Whitelist gegen Prompt-Injection) → 400
  5. HMAC-Token aus `/api/token` → 401
  6. Raum-Limit 60/min und globales Limit → 429
- **XSS:** Nachrichten werden nur als Text gerendert (kein `dangerouslySetInnerHTML`). Dazu kommen CSP, `X-Frame-Options: DENY` und `nosniff`.
- **Service Worker:** Er cacht nur die App-Shell. `/api/*` und Firebase-Traffic werden **nie** gecacht.

### Bekannte Grenzen
- Nachrichten liegen im Klartext in Firebase (keine Ende-zu-Ende-Verschlüsselung). Wer Raum-Name **und** PIN kennt, kann mitlesen. Nimm daher eine starke PIN.
- Das In-Memory-Rate-Limit gilt pro Serverless-Instanz. Die harte Grenze ist das Gemini-Kontingent selbst.
- Gemini-Free-Tier-Kontingente sind begrenzt. Bei 429/503/404 greifen automatisch die Fallback-Modelle, sonst zeigt die App das Original mit Hinweis und „Erneut versuchen“.
- Räume schließen nie und Nachrichten bleiben dauerhaft gespeichert. Beim Öffnen lädt die App die letzten 200 Nachrichten, ältere kommen beim Hochscrollen seitenweise nach.
- **Raum-Name und PIN merken!** Ohne beides ist der Verlauf nicht wiederherstellbar, es gibt keinen „PIN vergessen“-Weg.
- **Kosten:** An den Projekten ist keine Zahlungsmethode hinterlegt (Google: `billingEnabled: false`, Firebase Spark, Vercel Hobby). Missbrauch kann daher kein Geld kosten. Er kann höchstens das Gratis-Kontingent aufbrauchen, dann zeigt die App bis zum Reset die Originale.

---

## 🧑‍💻 Lokal entwickeln & testen

```bash
npm install
cp .env.example .env.local   # Werte eintragen
npm run dev
```

Tests (laufen auch ohne echte Keys gegen Emulator und Gemini-Mock):

```bash
# Firebase-Emulator (Java nötig) + Rules laden
npx firebase-tools emulators:start --only database --project demo-polyglot
node scripts/test-rules.mjs http://127.0.0.1:9000 demo-polyglot-default-rtdb

# Gemini-Mock + Production-Build gegen Emulator
node scripts/mock-gemini.mjs 9999 &
NEXT_PUBLIC_FIREBASE_DATABASE_URL=https://demo-polyglot-default-rtdb.firebaseio.com \
NEXT_PUBLIC_FIREBASE_EMULATOR_HOST=127.0.0.1:9000 \
GEMINI_API_KEY=test GEMINI_API_BASE=http://127.0.0.1:9999 APP_SECRET=$(openssl rand -hex 32) \
  sh -c 'npm run build && npm start'

node scripts/test-api.mjs http://localhost:3000 --expect-translation --rate-limit   # PWA + API-Security
node scripts/e2e.mjs http://localhost:3000                                          # 3 Browser-Sessions DE/DE/TR (braucht playwright)
node scripts/test-rules.mjs https://<deine-db>.firebasedatabase.app                 # Rules gegen Live-DB
```

Icons neu erzeugen: `npm run icons`.
