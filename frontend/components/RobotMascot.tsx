export default function RobotMascot({ className = '' }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 64 64"
      role="img"
      aria-label="Robô TributAI"
      focusable="false"
    >
      <defs>
        <linearGradient id="robot-head" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="100%" stopColor="#dbeafe" />
        </linearGradient>
      </defs>
      <line x1="32" y1="13" x2="32" y2="6" stroke="#a5f3fc" strokeWidth="3" strokeLinecap="round" />
      <circle cx="32" cy="5" r="3.2" fill="#a5f3fc" />
      <rect x="6" y="25" width="6" height="14" rx="3" fill="#c7d2fe" />
      <rect x="52" y="25" width="6" height="14" rx="3" fill="#c7d2fe" />
      <rect
        x="10"
        y="15"
        width="44"
        height="38"
        rx="14"
        fill="url(#robot-head)"
        stroke="#c7d2fe"
        strokeWidth="2"
      />
      <rect x="17" y="23" width="30" height="20" rx="10" fill="#1e1b4b" opacity="0.92" />
      <circle cx="25" cy="31" r="3.4" fill="#67e8f9" />
      <circle cx="39" cy="31" r="3.4" fill="#67e8f9" />
      <circle cx="26.2" cy="29.8" r="1.1" fill="#ffffff" />
      <circle cx="40.2" cy="29.8" r="1.1" fill="#ffffff" />
      <path
        d="M25 39c2.2 2.4 12.8 2.4 15 0"
        fill="none"
        stroke="#a5f3fc"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <circle cx="15.5" cy="40.5" r="2.4" fill="#f9a8d4" opacity="0.85" />
      <circle cx="48.5" cy="40.5" r="2.4" fill="#f9a8d4" opacity="0.85" />
    </svg>
  );
}
