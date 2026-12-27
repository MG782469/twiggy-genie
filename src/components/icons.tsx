const PATHS = {
  mic: "M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3ZM5 11a7 7 0 0 0 14 0M12 18v3",
  send: "M12 19V5M6 11l6-6 6 6",
  stop: "M7 7h10v10H7z",
  plug: "M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4",
  logout: "M10 4H5v16h5M15 8l4 4-4 4M19 12H9",
  cart: "M3 4h2l2.4 11h10.2L20 7H6M9 20h.01M17 20h.01",
  clock: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 7v5l3 2",
  check: "M5 12.5l4.5 4.5L19 7.5",
  close: "M6 6l12 12M18 6L6 18",
  plus: "M12 5v14M5 12h14",
  minus: "M5 12h14",
  friends: "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM2.5 20a6.5 6.5 0 0 1 13 0M16 4.3a3.5 3.5 0 0 1 0 6.4M18 14.2a6.5 6.5 0 0 1 3.5 5.8",
  edit: "M4 20h4L19 9l-4-4L4 16zM13 7l4 4",
  search: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14ZM16 16l4.5 4.5",
};
export type IconName = keyof typeof PATHS;

/** Decorative: the button or text beside it carries the name. */
export function Icon({ name, className = "size-5" }: { name: IconName; className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className={`shrink-0 ${className}`} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d={PATHS[name]} />
    </svg>
  );
}

/** A serving dome with a spark: dinner, granted. */
export function Logo({ className = "size-9" }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 36 36" className={`shrink-0 ${className}`}>
      <rect width="36" height="36" rx="10" fill="var(--chilli)" />
      <path d="M8 23a10 10 0 0 1 20 0z" fill="#fff" />
      <rect x="6" y="24.5" width="24" height="2.6" rx="1.3" fill="#fff" />
      <path d="M18 5l1.3 3.2L22.5 9.500l-3.2 1.300L18 14l-1.3-3.200L13.5 9.500l3.2-1.300z" fill="var(--turmeric)" />
    </svg>
  );
}
