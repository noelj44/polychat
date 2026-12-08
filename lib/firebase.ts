"use client";

import { getApps, initializeApp, type FirebaseApp } from "firebase/app";
import {
  browserLocalPersistence,
  connectAuthEmulator,
  indexedDBLocalPersistence,
  initializeAuth,
  type Auth,
} from "firebase/auth";
import { connectDatabaseEmulator, getDatabase, type Database } from "firebase/database";

// NEXT_PUBLIC_* values are public by design (Firebase web config is not a secret).
// Access is controlled by database.rules.json, not by hiding these values.
const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  databaseURL: process.env.NEXT_PUBLIC_FIREBASE_DATABASE_URL,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
};

/** Only used for local tests against the Firebase emulators (e.g. "127.0.0.1:9000"). */
const EMULATOR_HOST = process.env.NEXT_PUBLIC_FIREBASE_EMULATOR_HOST;
const AUTH_EMULATOR_HOST = process.env.NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST;

export const isFirebaseConfigured = Boolean(firebaseConfig.databaseURL);

let app: FirebaseApp | null = null;
let db: Database | null = null;
let auth: Auth | null = null;

function getApp(): FirebaseApp {
  if (app) return app;
  if (!isFirebaseConfigured) throw new Error("Firebase is not configured");
  app = getApps()[0] ?? initializeApp(firebaseConfig);
  return app;
}

/**
 * Email + password accounts. Initialised without the popup/redirect resolver: no OAuth
 * providers are used, so no auth iframe or third-party frame is ever loaded.
 */
export function getAuthInstance(): Auth {
  if (auth) return auth;
  auth = initializeAuth(getApp(), { persistence: [indexedDBLocalPersistence, browserLocalPersistence] });
  if (AUTH_EMULATOR_HOST) connectAuthEmulator(auth, `http://${AUTH_EMULATOR_HOST}`, { disableWarnings: true });
  return auth;
}

export function getDb(): Database {
  if (db) return db;
  // Auth first: the database then sends the signed-in account's token from the first connection on.
  getAuthInstance();
  db = getDatabase(getApp());
  if (EMULATOR_HOST) {
    const [host, port] = EMULATOR_HOST.split(":");
    connectDatabaseEmulator(db, host, Number(port || 9000));
  }
  return db;
}
