/** The product mark: a roll-up door with a signal-orange handle. */
export function Mark({ className = 'size-7' }: { className?: string }) {
  return (
    <svg viewBox="0 0 28 28" aria-hidden className={className}>
      <rect x="1" y="1" width="26" height="26" rx="3" fill="#1c1b18" stroke="#45423b" />
      {[7, 11, 15, 19].map(y => <rect key={y} x="5" y={y} width="18" height="1.6" fill="#a8a396" />)}
      <rect x="11" y="22" width="6" height="2.4" rx="0.6" fill="#e85d1a" />
    </svg>
  );
}
