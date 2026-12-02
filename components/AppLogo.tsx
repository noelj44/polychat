import { FLAG_RED, INNER, OUTER, STAR_POINTS } from "@/lib/flagArt";

/** App mark: Turkish flag emblem (same artwork as the generated PWA icons). */
export default function AppLogo({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 512 512" className={className} aria-hidden="true">
      <rect width="512" height="512" rx="116" fill={FLAG_RED} />
      <circle {...OUTER} fill="#fff" />
      <circle {...INNER} fill={FLAG_RED} />
      <polygon points={STAR_POINTS} fill="#fff" />
    </svg>
  );
}
