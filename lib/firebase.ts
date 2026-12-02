"use client";

import { getApps, initializeApp, type FirebaseApp } from "firebase/app";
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

/** Only used for local tests against the Firebase emulator (e.g. "127.0.0.1:9000"). */
const EMULATOR_HOST = process.env.NEXT_PUBLIC_FIREBASE_EMULATOR_HOST;

export const isFirebaseConfigured = Boolean(firebaseConfig.databaseURL);

let db: Database | null = null;

export function getDb(): Database {
  if (db) return db;
  if (!isFirebaseConfigured) throw new Error("Firebase is not configured");
  const app: FirebaseApp = getApps()[0] ?? initializeApp(firebaseConfig);
  db = getDatabase(app);
  if (EMULATOR_HOST) {
    const [host, port] = EMULATOR_HOST.split(":");
    connectDatabaseEmulator(db, host, Number(port || 9000));
  }
  return db;
}
