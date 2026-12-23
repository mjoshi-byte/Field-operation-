/** The Instawork "W" mark: a blue stroke and a grey V. */
export function InstaworkLogo({ className }: { className?: string }) {
  return (
    <svg viewBox="40 2 70 48" className={className} role="img" aria-label="Instawork">
      <g fill="none" strokeLinecap="round" strokeLinejoin="round" strokeWidth="12">
        <path d="M74 11 L86 40 L100 11" stroke="#CFD1D6" />
        <path d="M51 11 L64 40" stroke="#2850B4" />
      </g>
    </svg>
  );
}
