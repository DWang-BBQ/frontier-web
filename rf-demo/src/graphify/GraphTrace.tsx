export function GraphTrace({ live = false }: { live?: boolean }) {
  return <svg className={'gf-trace' + (live ? ' live' : '')} viewBox="0 0 288 130" fill="none" aria-hidden="true">
    <g stroke="#c0c1b9">
      <circle cx="153" cy="65" r="50"/>
      <path d="M28 103L252 20M77 17L229 113M86 94L196 107L219 32L128 24Z"/>
      <path d="M86 94L128 24L196 107" strokeDasharray="2 4"/>
      <path d="M66 88.5H74M70 84.5V92.5M233 26H241M237 22V30" stroke="#91928a"/>
    </g>
    <path fill="currentColor" d="M128 24L208 33L150 59Z M128 24L141 64L86 94Z M86 94L146 71L196 107Z M154 67L219 32L196 107Z"/>
    <path d="M149 65L128 24M149 65L196 107" stroke="var(--folio)" strokeWidth="2"/>
    <path className="gf-trace-path" d="M19 72L86 94L149 65L219 32L264 55" stroke="var(--ember)" strokeWidth="1.8"/>
    <g fill="var(--folio)" stroke="currentColor" strokeWidth="1.7">
      <circle cx="86" cy="94" r="4.25"/>
      <circle cx="128" cy="24" r="4.25"/>
      <circle cx="196" cy="107" r="4.25"/>
      <circle cx="219" cy="32" r="4.25"/>
    </g>
    <circle cx="149" cy="65" r="7" fill="var(--ember)" stroke="var(--folio)" strokeWidth="3"/>
  </svg>
}
