import { useId } from 'react'

const trail = 'M12 91C66 91 89 36 63 36C37 36 40 115 124 115'

// The upper wing follows Frontier's 11:24 slant. The lower wing doubles as a pen nib.
export function SddTrace() {
  const nib = useId()
  return <svg className="sdd-trace" viewBox="0 0 288 130" fill="none" aria-hidden="true">
    <defs>
      <mask id={nib} maskUnits="userSpaceOnUse" x="0" y="0" width="288" height="130">
        <rect width="288" height="130" fill="white"/>
        <circle cx="157" cy="82" r="5.25" fill="black"/>
        <path d="M157 82L124 115" stroke="black" strokeWidth="2.25"/>
        <circle cx="124" cy="115" r="4.6" fill="black"/>
      </mask>
    </defs>
    <g mask={`url(#${nib})`}>
      <g className="sdd-guides" stroke="#c0c1b9">
        <circle cx="163" cy="65" r="50"/>
        <path d="M50 115.5L270 27.5M94 0L256 81"/>
        <path d="M76.5 103.5H83.5M80 100V107M243.5 36.7H250.5M247 33.2V40.2" stroke="#aaa99f"/>
      </g>
      <g className="sdd-stroke" strokeWidth="1.65" strokeLinecap="round">
        <path d={trail} stroke="currentColor"/>
        <path className="sdd-ink" d={trail} pathLength="1" stroke="var(--ember)"/>
      </g>
      <path fill="currentColor" d="M86 49L132 56L110 8L182 44L202 33L238 39L213 44L183 72L178 73L175 80L124 115L148 82.2L86 101L143 67L175 48L137 64Z"/>
      <path fill="var(--ember)" d="M124 115L154 74L199 40Z"/>
    </g>
    <circle cx="124" cy="115" r="3.55" fill="var(--ember)"/>
  </svg>
}
