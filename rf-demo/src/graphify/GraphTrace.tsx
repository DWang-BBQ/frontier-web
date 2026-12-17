// Minimalist architectural constellation illustration sharing Frontier's ink-and-ember restraint.
export function GraphTrace({ live = false }: { live?: boolean }) {
  return <svg className={'gf-trace' + (live ? ' live' : '')} viewBox="0 0 280 128" fill="none" aria-hidden="true">
    <g stroke="#d3d3cb" strokeWidth="1">
      <line x1="22" y1="98" x2="258" y2="26"/>
      <circle cx="144" cy="64" r="46" strokeDasharray="2 4"/>
    </g>
    <g stroke="#9d9e96" strokeWidth="1.35">
      <path d="M54 88L108 42L168 62L228 36"/>
      <path d="M108 42L128 96L198 92L168 62"/>
      <path d="M54 88L128 96" strokeDasharray="3 3"/>
    </g>
    <path className="gf-trace-path" d="M54 88L108 42L168 62L228 36" stroke="var(--ember)" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round"/>
    <g fill="#191a18">
      <circle cx="54" cy="88" r="5"/>
      <circle cx="128" cy="96" r="4.5" fill="#faf9f5" stroke="#191a18" strokeWidth="1.6"/>
      <circle cx="198" cy="92" r="4.5" fill="#faf9f5" stroke="#191a18" strokeWidth="1.6"/>
      <circle cx="228" cy="36" r="5"/>
    </g>
    <circle cx="108" cy="42" r="6.5" fill="#191a18"/>
    <circle cx="168" cy="62" r="7.5" fill="var(--ember)"/>
    <circle cx="168" cy="62" r="12.5" stroke="var(--ember)" strokeWidth="1" opacity=".38"/>
  </svg>
}
