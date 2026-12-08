import type { NextConfig } from "next";

const isProd = process.env.NODE_ENV === "production";

// Firebase Realtime Database: WebSocket + long-polling fallback (script/iframe) on these hosts.
// Firebase Auth (email + password): REST calls only, no popup/redirect frames.
const emulatorHost = process.env.NEXT_PUBLIC_FIREBASE_EMULATOR_HOST;
const authEmulatorHost = process.env.NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST;
const firebaseHosts = [
  "https://*.firebaseio.com",
  "wss://*.firebaseio.com",
  "https://*.firebasedatabase.app",
  "wss://*.firebasedatabase.app",
  "https://identitytoolkit.googleapis.com",
  "https://securetoken.googleapis.com",
  // Local E2E tests against the Firebase emulators only.
  ...(emulatorHost ? [`http://${emulatorHost}`, `ws://${emulatorHost}`] : []),
  ...(authEmulatorHost ? [`http://${authEmulatorHost}`] : []),
];

const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' https://*.firebaseio.com https://*.firebasedatabase.app`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  `connect-src 'self' ${firebaseHosts.join(" ")}`,
  "frame-src https://*.firebaseio.com https://*.firebasedatabase.app",
  "worker-src 'self'",
  "manifest-src 'self'",
  // Decrypted photos/videos are shown from in-memory blob: URLs.
  "media-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // Camera + microphone only for this origin (in-app camera); nothing for embedded/third-party frames.
  { key: "Permissions-Policy", value: "camera=(self), microphone=(self), geolocation=(), payment=(), usb=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  // CSP only in production: the dev server needs eval for HMR.
  ...(isProd ? [{ key: "Content-Security-Policy", value: csp }] : []),
];

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  poweredByHeader: false,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      {
        source: "/sw.js",
        headers: [
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
      {
        source: "/api/:path*",
        headers: [{ key: "Cache-Control", value: "no-store" }],
      },
    ];
  },
};

export default nextConfig;
