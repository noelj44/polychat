"use client";

import { ChevronDown } from "lucide-react";
import { getLanguage, isLangCode, LANGUAGES, type LangCode } from "@/lib/languages";

interface Props {
  value: LangCode;
  onChange: (lang: LangCode) => void;
  /** "full": form field. "compact": header pill showing only flag + code. */
  variant?: "full" | "compact";
  label: string;
  id?: string;
}

/** Native <select> (best UX on iOS/Android) with flag rendering. */
export default function LanguageSelect({ value, onChange, variant = "full", label, id }: Props) {
  const lang = getLanguage(value);
  const select = (
    <select
      id={id}
      aria-label={label}
      value={value}
      onChange={(e) => {
        if (isLangCode(e.target.value)) onChange(e.target.value);
      }}
      className={
        variant === "compact"
          ? "absolute inset-0 h-full w-full cursor-pointer opacity-0"
          : "h-12 w-full cursor-pointer appearance-none rounded-xl bg-field pl-4 pr-10 text-base text-white outline-none ring-mine/60 focus:ring-2"
      }
    >
      {LANGUAGES.map((l) => (
        <option key={l.code} value={l.code}>
          {l.flag} {l.label}
        </option>
      ))}
    </select>
  );

  if (variant === "compact") {
    return (
      <div
        className="relative flex h-9 items-center gap-1 rounded-full bg-field px-2.5 text-sm font-medium text-white/90 focus-within:ring-2 focus-within:ring-mine/60"
        title={label}
      >
        <span aria-hidden="true" className="text-base leading-none">
          {lang.flag}
        </span>
        <span aria-hidden="true" className="uppercase">
          {lang.code}
        </span>
        <ChevronDown aria-hidden="true" className="h-3.5 w-3.5 text-muted" />
        {select}
      </div>
    );
  }

  return (
    <div className="relative">
      {select}
      <ChevronDown
        aria-hidden="true"
        className="pointer-events-none absolute right-3 top-1/2 h-5 w-5 -translate-y-1/2 text-muted"
      />
    </div>
  );
}
