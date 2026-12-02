/** The open monopitch spark from the brand kit. */
function Spark({ size = 28 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="#F8BC1E" aria-hidden="true">
      {[0, 90, 180, 270].map((a) => (
        <g key={a} transform={`rotate(${a} 12 12)`}>
          <path d="M11 9.6 L13 9.6 L13 0.8 L11 3 Z" />
        </g>
      ))}
    </svg>
  );
}

/**
 * Heliaxis's own badge for the scheme, in the house style (charcoal, gold spark, mono label). It is not the government's mark and does not
 * look like it: no crest, no "funded by". Used until the scheme's official logo is added in the admin.
 */
export function SchemeBadge({ name }: { name: string }) {
  return (
    <span className="v5-badge" role="img" aria-label={`Finance through the ${name}`}>
      <Spark />
      <span className="v5-badge__t">
        <small>Finance through the</small>
        <b>{name}</b>
      </span>
    </span>
  );
}
