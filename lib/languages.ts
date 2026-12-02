/**
 * Single source of truth for supported languages.
 * Shared by client (dropdowns) and server (whitelist validation for /api/translate).
 * The Firebase rules (database.rules.json) contain the same code list – keep in sync.
 */
export const LANGUAGES = [
  { code: "de", flag: "🇩🇪", label: "Deutsch", englishName: "German" },
  { code: "en", flag: "🇬🇧", label: "English", englishName: "English" },
  { code: "es", flag: "🇪🇸", label: "Español", englishName: "Spanish" },
  { code: "tr", flag: "🇹🇷", label: "Türkçe", englishName: "Turkish" },
  { code: "fr", flag: "🇫🇷", label: "Français", englishName: "French" },
  { code: "it", flag: "🇮🇹", label: "Italiano", englishName: "Italian" },
  { code: "pt", flag: "🇵🇹", label: "Português", englishName: "Portuguese" },
  { code: "ru", flag: "🇷🇺", label: "Русский", englishName: "Russian" },
  { code: "ar", flag: "🇸🇦", label: "العربية", englishName: "Arabic" },
  { code: "pl", flag: "🇵🇱", label: "Polski", englishName: "Polish" },
  { code: "ja", flag: "🇯🇵", label: "日本語", englishName: "Japanese" },
  { code: "ko", flag: "🇰🇷", label: "한국어", englishName: "Korean" },
  { code: "zh", flag: "🇨🇳", label: "中文", englishName: "Chinese (Simplified)" },
] as const;

export type LangCode = (typeof LANGUAGES)[number]["code"];
export type Language = (typeof LANGUAGES)[number];

const BY_CODE = new Map<string, Language>(LANGUAGES.map((l) => [l.code, l]));

export function isLangCode(value: unknown): value is LangCode {
  return typeof value === "string" && BY_CODE.has(value);
}

export function getLanguage(code: LangCode): Language {
  return BY_CODE.get(code)!;
}

/** Best guess from the browser language, falling back to German. */
export function detectBrowserLang(): LangCode {
  if (typeof navigator === "undefined") return "de";
  for (const tag of navigator.languages ?? [navigator.language]) {
    const base = tag?.toLowerCase().split("-")[0];
    if (isLangCode(base)) return base;
  }
  return "de";
}

export const MAX_MESSAGE_LENGTH = 1500;
export const MAX_NAME_LENGTH = 30;
export const MAX_ROOM_NAME_LENGTH = 60;
export const MIN_PIN_LENGTH = 4;
export const MAX_PIN_LENGTH = 64;
