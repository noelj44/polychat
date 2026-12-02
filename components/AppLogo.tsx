/** App mark (same artwork as the generated PWA icons). */
export default function AppLogo({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 512 512" className={className} aria-hidden="true">
      <defs>
        <linearGradient id="logo-bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#3a9bff" />
          <stop offset="1" stopColor="#5e5ce6" />
        </linearGradient>
      </defs>
      <rect width="512" height="512" rx="116" fill="url(#logo-bg)" />
      <path
        d="M118 132h176a40 40 0 0 1 40 40v92a40 40 0 0 1-40 40h-96l-52 40v-40h-28a40 40 0 0 1-40-40v-92a40 40 0 0 1 40-40z"
        fill="#fff"
        fillOpacity=".38"
      />
      <path d="M140 184h120M140 222h86" stroke="#fff" strokeWidth="22" strokeLinecap="round" />
      <path
        d="M218 236h176a40 40 0 0 1 40 40v84a40 40 0 0 1-40 40h-28v42l-54-42h-94a40 40 0 0 1-40-40v-84a40 40 0 0 1 40-40z"
        fill="#fff"
      />
      <circle cx="252" cy="318" r="17" fill="#2f7cf6" />
      <circle cx="306" cy="318" r="17" fill="#4a6ef0" />
      <circle cx="360" cy="318" r="17" fill="#5e5ce6" />
    </svg>
  );
}
