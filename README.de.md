<img src="public/icon-192.png" width="64" alt="PolyChat-Icon">

# PolyChat

[English](README.md) · **Deutsch**

**Echtzeit-Chat, in dem alle in ihrer eigenen Sprache schreiben und die Nachrichten der anderen automatisch übersetzt lesen.** Installierbare PWA ohne Telefonnummer: Mit E-Mail und eindeutigem **@Namen** für 1:1-Chats auf allen deinen Geräten, oder ganz ohne Konto in einem Gruppenraum mit Raum-Name und PIN.

**Live:** https://polyglot-chat-sf42.vercel.app

<p>
  <img src="docs/screenshots/chats.png" width="32%" alt="Chatliste mit 1:1-Chats und einem Gruppenraum, Vorschau in der Sprache des Lesers">
  <img src="docs/screenshots/chat-de.png" width="32%" alt="1:1-Chat aus Sicht der deutschsprachigen Person">
  <img src="docs/screenshots/chat-tr.png" width="32%" alt="Derselbe Chat auf Türkisch">
</p>
<p>
  <img src="docs/screenshots/profile.png" width="32%" alt="Eigenes Profil mit @Namen, QR-Code und Profil-Link">
  <img src="docs/screenshots/camera.png" width="32%" alt="Kamera: Tippen für Foto, Halten für Video, Blitz und Kamerawechsel">
  <img src="docs/screenshots/preview.png" width="32%" alt="Vorschau vor dem Senden: Einmal-Ansicht oder im Chat speichern">
</p>

## Highlights

- **Übersetzung pro Leser:** Jede Nachricht erscheint bei allen in ihrer Sprache (13 Sprachen), auch in Gruppen mit mehreren Sprachen und in den Push-Mitteilungen.
- **Schwerpunkt Deutsch ↔ Türkisch:** eigene türkische Oberfläche. Türkisch ohne Sonderzeichen („nasilsin“) und deutsch-türkisch gemischte Sätze werden verstanden. Anreden und Redewendungen („abi“, „inşallah“, „geçmiş olsun“) bleiben sinngemäß erhalten. Deutsche Behördenbegriffe stehen im Türkischen zusätzlich in Klammern, z. B. „Yabancılar Dairesi (Ausländeramt)“.
- **@Namen statt Telefonnummer:** Registrierung mit E-Mail und Passwort, eindeutiger @Name, 1:1-Chats per exaktem @Namen, Profil-Link oder QR-Code. Es gibt keine Nutzersuche und keine Nutzerliste. 1:1-Chats und Räume stehen in einer gemeinsamen Chatliste, neueste zuerst, mit Ungelesen-Markierung und Vorschau in deiner Sprache.
- **Räume ohne Konto:** Gruppen funktionieren nur mit Raum-Name + PIN. Der Browser berechnet `SHA-256(Raum + PIN)`, die Datenbank kennt weder Raum-Namen noch PIN.
- **Fotos und Videos Ende-zu-Ende-verschlüsselt** (Räume: Schlüssel aus Raum + PIN; 1:1-Chats: ECDH zwischen den beiden Konten) mit Snapchat-artiger Kamera (Tippen = Foto, Halten = Video, Ringblitz, Galerie). Die Einmal-Ansicht erzwingen die Datenbank-Rules, nicht nur die App.
- **Antworten per Wischen** mit Zitat in der Sprache des Lesers.
- **0 € Betrieb:** Firebase Spark, Gemini Free Tier, Vercel Hobby, ohne hinterlegte Zahlungsmethode.

## Architektur

```mermaid
flowchart LR
  A["Browser · Next.js-PWA<br/>Web Crypto (AES-GCM, PBKDF2, ECDH)"] -- "Nachrichten, verschlüsselte Medien<br/>(Security Rules = Zugriffskontrolle)" --> DB[("Firebase<br/>Realtime Database")]
  A -- "E-Mail + Passwort" --> AU["Firebase<br/>Authentication"]
  A -- "/api/translate<br/>/api/push/notify" --> S["Vercel Functions<br/>(Token, Rate-Limits)"]
  S --> G["Gemini API"]
  S -- "Web Push (VAPID, RFC 8291)" --> P["Push-Dienste<br/>Apple · Google · Mozilla"]
  S -- "liest Nachricht selbst<br/>(1:1: mit ID-Token des Absenders)" --> DB
```

- **Datenbank direkt vom Client, abgesichert durch Rules:** Clients schreiben direkt in die Realtime Database. Die Security Rules validieren jedes Feld (Schema, Server-Zeitstempel, append-only, gefälschte Zitate unmöglich, Medien nur mit passenden Metadaten).
- **Übersetzung nur serverseitig:** Der Gemini-Key verlässt nie den Server. Kurzlebige HMAC-Tokens, Origin-Prüfung und Rate-Limits pro IP, Raum und global schützen das Gratis-Kontingent.
- **Konten ohne Admin-Zugang auf dem Server:** Die Anmeldung läuft im Browser (Firebase Authentication). Für 1:1-Chats liest der Server die Datenbank mit dem ID-Token des Absenders, für ihn gelten also dieselben Rules wie für den Client.
- **Push ohne Cloud Functions:** Der Absender stößt `/api/push/notify` an. Der Server liest die Nachricht selbst aus der Datenbank, übersetzt pro Empfänger und verschickt sie Ende-zu-Ende-verschlüsselt an die Push-Dienste (nur bekannte Hosts, SSRF-Schutz).

## Technik

- Next.js 16 (App Router, TypeScript) · Tailwind CSS 4 · lucide-react
- Firebase Realtime Database (Spark-Tarif, 0 €) für Live-Nachrichten
- Firebase Authentication (E-Mail + Passwort) für Konten und @Namen
- Google Gemini (`gemini-3.5-flash-lite`, Free Tier) für die Übersetzung, ausschließlich serverseitig über `POST /api/translate`
  - `gemini-2.5-flash` ist für neu angelegte Google-Projekte nicht mehr verfügbar (HTTP 404, Stand 12/2026). Daher gilt die Kette `gemini-3.5-flash-lite` → `gemini-flash-lite-latest` → `gemini-flash-latest`, per `GEMINI_MODEL` überschreibbar.
- Web Push (VAPID, `web-push`) für Mitteilungen bei neuen Nachrichten, ohne Firebase Cloud Functions (die bräuchten den Blaze-Tarif)
- Hosting auf Vercel (Hobby, 0 €)

## Qualitätssicherung

Rund 450 automatisierte Prüfungen, lokal gegen die Firebase-Emulatoren (Datenbank + Auth), einen Gemini-Mock und einen nachgebauten Push-Dienst:

- **Security Rules** (193 Prüfungen): Schema, append-only, Einmal-Ansicht, Medien-Metadaten, gefälschte Zitate, eindeutige @Namen, Mitgliedschaft in 1:1-Chats, private Kontodaten
- **API-Sicherheit:** Origin, Token, Größenlimits, Rate-Limits
- **Playwright-E2E** mit mehreren Browser-Sessions in verschiedenen Sprachen, echten Touch-Gesten und Fake-Kamera (Foto, Video, Einmal-Ansicht, Entschlüsselung)
- **Konten:** Registrierung, vergebene @Namen, 1:1-Chat mit Übersetzung, verschlüsseltes Foto zwischen zwei Konten, Profil-Link, zweites Gerät, Push per ID-Token, Abmelden, Passwort-Reset
- **Push:** Der Test-Push-Dienst entschlüsselt die echten Payloads und prüft die VAPID-Signatur.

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

**Chatten:** Für 1:1-Chats anmelden (siehe unten), oder ohne Konto einem Gruppenraum beitreten: ✎ (Neuer Chat) → *Raum beitreten*, dann Name, Raum-Name, Raum-PIN und Sprache eingeben. Wer denselben Raum-Namen und dieselbe PIN eingibt, landet im selben Chat. Beim Raum-Namen spielen Groß-/Kleinschreibung und Sonderzeichen keine Rolle („Ayşe İzmir“ = „ayse izmir“, egal ob türkische oder deutsche Tastatur). Die PIN muss exakt stimmen. Über 🔗 in der Kopfzeile kopierst du einen Einladungslink (`?room=…`). **Die PIN teilst du separat mit**, sie steht nie im Link.

---

## 👤 Konten, @Namen & 1:1-Chats

- **Registrieren:** *Anmelden oder registrieren* → E-Mail + Passwort (mindestens 8 Zeichen) → **@Namen** wählen (3–20 Zeichen: a–z, 0–9, `_`, beginnt mit einem Buchstaben; ob er frei ist, siehst du schon beim Tippen), Anzeigename und Sprache.
- **Chat starten:** ✎ (Neuer Chat) → exakten @Namen eingeben. Oder dein Profil teilen: oben auf deinen Avatar tippen → QR-Code, *Link kopieren* (`/?u=deinname`) oder *Teilen*. Der Link bzw. der gescannte Code öffnet den 1:1-Chat direkt. Ohne Konto wird zuerst die Registrierung angeboten, danach öffnet sich der Chat.
- **Keine Suche:** Nur der exakte @Name findet jemanden. Die Nutzerliste ist nicht lesbar.
- **Eine Chatliste:** 1:1-Chats und Räume zusammen, neueste Aktivität zuerst, mit Ungelesen-Punkt und Vorschau in deiner Sprache. Zurück (oder die Zurück-Geste des Systems) führt zur Liste.
- **Alle deine Geräte:** Auf einem anderen Gerät anmelden, und deine 1:1-Chats sind da, samt gespeicherten Fotos: Der Schlüssel kommt aus einer mit deinem Passwort verschlüsselten Sicherung. Räume bleiben pro Gerät und hängen nicht am Konto.
- **Passwort vergessen:** *Passwort vergessen?* schickt eine E-Mail zum Zurücksetzen. Danach lassen sich ältere Fotos in 1:1-Chats nicht mehr öffnen (siehe *Bekannte Grenzen*).
- **Abmelden:** Avatar → *Abmelden*. Entfernt Schlüssel und 1:1-Mitteilungen von diesem Gerät.

> 🇹🇷 **Türkçe:** E-posta ve şifreyle kaydol, benzersiz bir **@ad** seç. Birebir sohbet için ✎ → tam @adı gir ya da profilindeki QR kodu veya bağlantıyı paylaş. Odalar hesap olmadan da çalışır.

---

## 🔔 Mitteilungen (Push)

Neue Nachrichten erscheinen als Mitteilung auf dem Sperrbildschirm: Absender als Titel, Text **in deiner Sprache übersetzt**.

- **Android (Chrome) / Desktop:** Im Chat oben im Hinweis **„Aktivieren“** tippen und erlauben.
- **iPhone / iPad:** Funktioniert nur in der installierten App (iOS/iPadOS 16.4 oder neuer). Erst „Zum Home-Bildschirm“ hinzufügen, die App vom Home-Bildschirm öffnen, dann **„Aktivieren“** tippen und erlauben.
- Solange du den Chat gerade offen hast, kommt keine Mitteilung, nur der Ton.
- 🔔 in der Kopfzeile schaltet **stumm**: auf diesem Gerät keine Töne und keine Mitteilungen.
- **1:1-Chats:** Einmal aktiviert, gilt es für alle deine 1:1-Chats auf diesem Gerät. Abmelden beendet sie.
- **Raum verlassen** beendet die Mitteilungen für diesen Raum auf diesem Gerät.
- Abgelehnt und doch gewünscht? In den Browser- bzw. iOS-Einstellungen Mitteilungen für die App erlauben.

> 🇹🇷 **Türkçe:** Sohbette üstteki **“Aç”** düğmesine dokun ve izin ver. iPhone’da yalnızca ana ekrana eklenen uygulamada çalışır (iOS 16.4+). 🔔 simgesi bu cihazda sesleri ve bildirimleri kapatır.

---

## ↩️ Auf Nachrichten antworten

- **Handy:** Nachricht **nach rechts wischen**. Sie erscheint dann hervorgehoben über dem Eingabefeld, die Tastatur öffnet sich. ✕ oder Escape bricht ab.
- **Desktop:** Mit der Maus über die Nachricht fahren und auf ↩ klicken.
- Die gesendete Antwort zeigt das Zitat (Absender + Textanfang) oben in der Blase, jeweils **in der Sprache des Lesers**. Ein Tipp auf das Zitat springt zur Originalnachricht und hebt sie kurz hervor.
- Ein Wisch nach rechts darf schräg sein (bis ca. 50°, typischer Daumenbogen). Steiler wird normal gescrollt. Auch ein kurzer, schneller Wisch löst aus.

> 🇹🇷 **Türkçe:** Yanıtlamak için mesajı **sağa kaydır**. Masaüstünde mesajın üzerine gelip ↩ simgesine tıkla. Alıntıya dokununca orijinal mesaja gidilir.

---

## 📷 Fotos & Videos (Ende-zu-Ende-verschlüsselt)

- **Aufnehmen:** Das Kamera-Symbol links neben dem Eingabefeld öffnet die Kamera direkt. **Tippen** = Foto, **gedrückt halten** = Video (max. 30 s, Ring zeigt die Restzeit).
- **Oben:** Schließen, Blitz, Kamera wechseln. Der Blitz der Frontkamera ist ein heller Bildschirmring (bei Fotos und während der ganzen Videoaufnahme). Der Blitz der Rückkamera erscheint nur, wenn der Browser die Taschenlampe freigibt (auf dem iPhone in der Regel nicht).
- **Galerie:** Das Symbol links neben dem Auslöser öffnet die Galerie des Geräts. Fotos werden verkleinert. Videos werden nicht neu kodiert, deshalb gilt höchstens 8 MB und 30 s.
- **Einmal-Ansicht (Standard):** Beim Öffnen wird das Medium entschlüsselt, auf dem Server gelöscht und erst danach angezeigt. Der Absender sieht „Geöffnet“. Ungeöffnete Einmal-Medien werden nach 30 Tagen gelöscht (vom ersten Gerät, das den Raum danach öffnet).
- **„Im Chat speichern“** gibt es nur für Fotos. **Videos sind immer Einmal-Ansicht** (Speicherplatz: die Gratis-Datenbank hat 1 GB). Das erzwingen die Rules, nicht nur die App.
- Videos der Frontkamera werden wie die Vorschau und die Fotos **gespiegelt** abgespielt.
- **Verschlüsselung in Räumen:** Der Schlüssel wird beim Beitreten aus Raum-Name + PIN abgeleitet (PBKDF2-SHA256, 600 000 Runden, AES-GCM-256, nicht exportierbar in IndexedDB).
- **Verschlüsselung in 1:1-Chats:** Jedes Konto hat ein ECDH-P-256-Schlüsselpaar. Beide Seiten leiten aus dem eigenen privaten und dem öffentlichen Schlüssel des anderen denselben AES-GCM-256-Schlüssel ab (HKDF-SHA256, an den Chat gebunden). Der private Schlüssel liegt auf dem Server nur mit deinem Passwort verschlüsselt (PBKDF2-SHA256, 600 000 Runden) und auf jedem Gerät nicht exportierbar.
- In Firebase liegt nur Chiffretext in 512-KiB-Stücken. Gespeicherte Fotos werden verschlüsselt im Gerät zwischengespeichert, entschlüsselt nur im Arbeitsspeicher.

> 🇹🇷 **Türkçe:** Kamera simgesine dokun: **dokun** = fotoğraf, **basılı tut** = video (en fazla 30 sn). Varsayılan **tek seferlik**: açılınca sunucudan silinir. Fotoğraflar „Sohbette kaydet“ ile kalabilir, videolar her zaman tek seferliktir.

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
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY` | Vercel | nein (öffentlich by design) | Web-Push: öffentlicher Server-Schlüssel |
| **`VAPID_PRIVATE_KEY`** | Vercel (**Sensitive**) | **ja** | Web-Push: signiert Push-Nachrichten, nur serverseitig |
| `VAPID_SUBJECT` | optional | nein | Kontakt-URL für Push-Dienste, Standard: Produktions-URL |
| `GEMINI_MODEL` | optional | nein | Standard `gemini-3.5-flash-lite` |
| `ALLOWED_ORIGINS` | optional | nein | Zusätzliche erlaubte Origins (eigene Domain) |

Regeln:
- Geheimnisse **nie** mit `NEXT_PUBLIC_` benennen, sonst landen sie im Browser-Bundle.
- Die Firebase-Web-Config ist **kein** Geheimnis. Den Schutz übernehmen die Security Rules (`database.rules.json`).
- **Key rotieren:** In [AI Studio](https://aistudio.google.com/apikey) einen neuen Key erstellen und in Vercel bei `GEMINI_API_KEY` ersetzen. Danach *Deployments → Redeploy* ausführen und den alten Key in AI Studio löschen. `APP_SECRET` kann jederzeit neu gesetzt werden (`openssl rand -hex 32`). Offene Clients holen sich automatisch ein neues Token.
- **VAPID-Schlüssel erzeugen/rotieren:** `npx web-push generate-vapid-keys`, beide Werte in Vercel setzen (privaten als *Sensitive*), neu deployen. Bestehende Abos passen dann nicht mehr. Die App erkennt das beim nächsten Öffnen und meldet das Gerät automatisch neu an.
- Lokal liegen die Werte in `.env.local` (git-ignoriert). Als Vorlage dient `.env.example`.

---

## 🚀 Einrichtung von Null (alles Free-Tier, keine Kreditkarte)

1. **Firebase:** [console.firebase.google.com](https://console.firebase.google.com). Projekt anlegen, dann *Build → Realtime Database → Datenbank erstellen* (z. B. `europe-west1`, **gesperrter Modus**).
2. **Authentication:** *Build → Authentication → Jetzt starten → Anmeldemethode → E-Mail-Adresse/Passwort → Aktivieren* (die Option „Link per E-Mail“ wird nicht gebraucht).
3. **Rules:** Im Tab *Regeln* den Inhalt von [`database.rules.json`](database.rules.json) einfügen und **Veröffentlichen**. Alternativ per CLI: `npx firebase-tools deploy --only database --project <id>`.
4. **Web-App:** Unter *Projekteinstellungen → Meine Apps → Web (`</>`)* eine Web-App registrieren und die `firebaseConfig`-Werte übernehmen.
5. **Gemini-Key:** [aistudio.google.com/apikey](https://aistudio.google.com/apikey) → *Create API key*. Alternativ legst du in der Google Cloud Console des Firebase-Projekts einen API-Key an, beschränkt auf die „Generative Language API“. So ist dieses Projekt eingerichtet.
6. **Vercel:** Repo importieren oder `npx vercel --prod` ausführen und alle Variablen aus der Tabelle setzen. Nach Änderungen an Variablen neu deployen.

---

## 🛡️ Sicherheit (Kurzüberblick)

- **Räume:** Der Browser berechnet `roomHash = SHA-256(Raum-Name + PIN)` per Web Crypto. In Firebase existiert nur `rooms/{roomHash}/…` mit `messages`, `push` (Push-Abos je Gerät), `presence` (Gerät hat den Chat gerade offen) und `notified` (Einmal-Marker je Nachricht). Raum-Name und PIN werden nie gespeichert oder übertragen.
- **Konten:** Firebase speichert nur, was die App braucht, an drei Stellen:
  - `usernames/{name}` → uid: nur exakter Abruf, Auflisten ist verboten. Ein Name wird einmalig zusammen mit dem Profil in einem atomaren Schreibvorgang belegt.
  - `profiles/{uid}`: @Name, Anzeigename, Sprache und öffentlicher Schlüssel. Nur für angemeldete Nutzer lesbar.
  - `users/{uid}`: private Daten (verschlüsselte Schlüsselsicherung, Chat-Index, Push-Anmeldungen). Nur der Eigentümer kann sie lesen. 1:1-Partner dürfen nur den Chat-Index aktualisieren und die Push-Anmeldungen lesen, die zum Benachrichtigen nötig sind.
- **1:1-Chats** liegen unter `dms/{uidA_uidB}`. Nur die beiden Mitglieder dürfen lesen und schreiben. Jede Nachricht trägt die uid des Absenders (gegen das angemeldete Konto geprüft), und Zitate müssen zum Absender der zitierten Nachricht passen.
- **Firebase-Rules:** Lesen und Schreiben auf `/` und `/rooms` ist verboten, Räume lassen sich also nicht auflisten. Zugriff gibt es nur auf `rooms/<64-hex>/messages`. Das Schema wird strikt validiert: `sender` 1–30, `text` 1–1500, `sourceLang` aus der Whitelist, Server-Zeitstempel. Nachrichten sind append-only, Überschreiben und Löschen ist unmöglich. Antworten (`replyTo`) werden gegen die zitierte Nachricht geprüft: Sie muss im selben Raum existieren, Absender, Geräte-ID und Sprache müssen übereinstimmen, und der Zitattext (max. 300 Zeichen) muss der Anfang des Originaltextes sein. Ein gefälschtes Zitat ist damit nicht möglich.
- **`/api/translate`:** Die Prüfungen laufen in dieser Reihenfolge:
  1. Origin/Referer + `Sec-Fetch-Site` → 403
  2. JSON-Pflicht → 415, Größenlimit → 413
  3. IP-Rate-Limit 30/min → 429
  4. Strikte Validierung (Text 1–1500 Zeichen, Sprachen nur aus der Whitelist gegen Prompt-Injection) → 400
  5. HMAC-Token aus `/api/token` → 401
  6. Raum-Limit 60/min und globales Limit → 429
- **`/api/push/notify`:** gleiche Prüfkette wie oben (Origin, JSON, Größe, IP-Limit, Validierung, Token, Raum-Limit). Zusätzlich:
  - Der Server liest die Nachricht selbst aus der Datenbank. Der Client kann keinen Text einschleusen. Nur Nachrichten der letzten 2 Minuten lösen Mitteilungen aus.
  - Pro Nachricht gibt es höchstens eine Mitteilungsrunde (Einmal-Marker, per Rules geschützt).
  - 1:1-Chats verlangen zusätzlich das Firebase-ID-Token des Absenders. Der Server liest Nachricht und Geräte des Partners mit diesem Token, die Rules gelten also auch für ihn. Nicht-Mitglieder bekommen 403.
  - Push-Ziele nur an bekannte Push-Dienste (Google, Apple, Mozilla, Microsoft). Andere Adressen ruft der Server nie auf (SSRF-Schutz).
  - Inhalte sind Ende-zu-Ende für das Gerät verschlüsselt (aes128gcm, RFC 8291). Google und Apple sehen nur verschlüsselte Daten. Abgelaufene Abos (404/410) werden automatisch gelöscht.
- **Fotos/Videos:** Ende-zu-Ende-verschlüsselt (siehe oben). Die Rules lassen Medien-Stücke nur einmal schreiben, die Metadaten erst nach dem ersten Stück, Löschen nur für Einmal-Medien, und eine Nachricht nur mit passenden Metadaten (Art, Einmal-Ansicht, Größe, Videolänge ≤ 31 s). Jedes Stück ist per AAD an Raum, Medium, Art und Position gebunden. Mitteilungen zeigen nur „📷 Foto“ / „🎥 Video“.
- **XSS:** Nachrichten werden nur als Text gerendert (kein `dangerouslySetInnerHTML`). Dazu kommen CSP, `X-Frame-Options: DENY` und `nosniff`.
- **Service Worker:** Er cacht nur die App-Shell. `/api/*` und Firebase-Traffic werden **nie** gecacht. Push-Nachrichten zeigt er immer als Mitteilung an (Pflicht auf iOS).

### Bekannte Grenzen
- Textnachrichten liegen im Klartext in Firebase (Fotos und Videos sind Ende-zu-Ende-verschlüsselt). Wer Raum-Name **und** PIN kennt, kann mitlesen und Medien entschlüsseln. Nimm daher eine starke PIN.
- **1:1-Chats:** Auch hier sind Texte nicht Ende-zu-Ende-verschlüsselt (der Server übersetzt sie). Wer deinen @Namen kennt, kann dir schreiben. Blockieren gibt es noch nicht.
- **Konten:** E-Mail-Adressen werden nicht bestätigt. Ein Passwort-Reset erzeugt ein neues Schlüsselpaar, ältere Fotos in 1:1-Chats lassen sich danach nicht mehr öffnen. Deine 1:1-Partner können die Push-Adressen deiner Geräte lesen (nötig, um dich ohne Admin-Zugang auf dem Server zu benachrichtigen). Ohne den privaten VAPID-Schlüssel des Servers können sie dorthin nichts senden.
- **Einmal-Ansicht** verhindert keine Screenshots oder Bildschirmaufnahmen. In Räumen mit mehr als zwei Personen verbraucht der Erste, der öffnet, das Medium.
- iPhone-Galerievideos (HEVC) laufen auf manchen Android-Geräten nicht.
- Das In-Memory-Rate-Limit gilt pro Serverless-Instanz. Die harte Grenze ist das Gemini-Kontingent selbst.
- Gemini-Free-Tier-Kontingente sind begrenzt. Bei 429/503/404 greifen automatisch die Fallback-Modelle, sonst zeigt die App das Original mit Hinweis und „Erneut versuchen“.
- Räume schließen nie und Nachrichten bleiben dauerhaft gespeichert. Beim Öffnen lädt die App die letzten 200 Nachrichten, ältere kommen beim Hochscrollen seitenweise nach.
- **Mitteilungen:** Auf dem Sperrbildschirm ist der Nachrichtentext sichtbar, sofern die Geräteeinstellungen das erlauben. Wird die App abrupt beendet, kann bis zu ca. 35 Sekunden lang noch „Chat offen“ gelten, und in diesem Fenster kommt keine Mitteilung. Schreibst du selbst von einem zweiten Gerät aus, bekommt dein anderes Gerät die Mitteilung ebenfalls.
- **Raum-Name und PIN merken!** Ohne beides ist der Verlauf nicht wiederherstellbar, es gibt keinen „PIN vergessen“-Weg.
- **Kosten:** An den Projekten ist keine Zahlungsmethode hinterlegt (Google: `billingEnabled: false`, Firebase Spark, Vercel Hobby). Missbrauch kann daher kein Geld kosten. Er kann höchstens das Gratis-Kontingent aufbrauchen, dann zeigt die App bis zum Reset die Originale.

---

## 🧑‍💻 Lokal entwickeln & testen

```bash
npm install
cp .env.example .env.local   # Werte eintragen
npm run dev
```

Tests (laufen auch ohne echte Keys gegen die Emulatoren und einen Gemini-Mock):

```bash
# Firebase-Emulatoren (Java nötig) + Rules laden
npx firebase-tools emulators:start --only database,auth --project demo-polyglot
node scripts/test-rules.mjs http://127.0.0.1:9000 demo-polyglot-default-rtdb
node scripts/test-rules-accounts.mjs http://127.0.0.1:9000 demo-polyglot-default-rtdb http://127.0.0.1:9099

# Gemini-Mock + Production-Build gegen Emulator
node scripts/mock-gemini.mjs 9999 &
NEXT_PUBLIC_FIREBASE_DATABASE_URL=https://demo-polyglot-default-rtdb.firebaseio.com \
NEXT_PUBLIC_FIREBASE_PROJECT_ID=demo-polyglot NEXT_PUBLIC_FIREBASE_API_KEY=demo-key \
NEXT_PUBLIC_FIREBASE_EMULATOR_HOST=127.0.0.1:9000 NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 \
GEMINI_API_KEY=test GEMINI_API_BASE=http://127.0.0.1:9999 APP_SECRET=$(openssl rand -hex 32) \
  sh -c 'npm run build && npm start'

node scripts/test-api.mjs http://localhost:3000 --expect-translation --rate-limit   # PWA + API-Security
node scripts/e2e.mjs http://localhost:3000                                          # 3 Browser-Sessions DE/DE/TR (braucht playwright)
node scripts/test-reply.mjs http://localhost:3000                                   # Wischen zum Antworten (echte Touch-Events), Zitat, Sprung
node scripts/test-media.mjs http://localhost:3000                                   # Kamera (Fake-Kamera), Foto/Video, Einmal-Ansicht, Verschlüsselung, Entsperren
node scripts/test-rules.mjs https://<deine-db>.firebasedatabase.app                 # Rules gegen Live-DB
```

Push-Test (lokal, mit nachgebautem Push-Dienst; entschlüsselt die echten Push-Nachrichten und prüft die VAPID-Signatur):

```bash
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 7 \
  -keyout key.pem -out cert.pem -subj /CN=localhost -addext subjectAltName=DNS:localhost
node scripts/mock-push.mjs cert.pem key.pem 9998 &
# Build/Start wie oben, zusätzlich mit Test-Schlüsseln aus `npx web-push generate-vapid-keys`:
#   NEXT_PUBLIC_VAPID_PUBLIC_KEY=… VAPID_PRIVATE_KEY=… VAPID_SUBJECT=https://polychat.test
#   PUSH_TEST_ENDPOINT_HOST=localhost:9998 NODE_EXTRA_CA_CERTS=cert.pem
NODE_EXTRA_CA_CERTS=cert.pem NEXT_PUBLIC_VAPID_PUBLIC_KEY=… VAPID_SUBJECT=https://polychat.test \
  node scripts/test-push.mjs http://localhost:3000
# Konten + 1:1-Chats (gleiches Setup wie der Push-Test)
NODE_EXTRA_CA_CERTS=cert.pem node scripts/test-accounts.mjs http://localhost:3000
```

`PUSH_TEST_ENDPOINT_HOST` wirkt nur außerhalb von Vercel.

Icons neu erzeugen: `npm run icons`.
