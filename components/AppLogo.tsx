import { BRAND_BG, BRAND_FG, MARK_PATH } from "@/lib/brandMark";

/** App mark: two facing speech bubbles, overlap cut out (same artwork as the generated PWA icons). */
export default function AppLogo({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 512 512" className={className} aria-hidden="true">
      <rect width="512" height="512" rx="116" fill={BRAND_BG} />
      <path d={MARK_PATH} fill={BRAND_FG} fillRule="evenodd" />
    </svg>
  );
}
