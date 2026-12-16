import { useId } from 'react'

// Four layered sheets share the same isometric projection as Review's RevisionTrace.
export function SddTrace({ step = 0, live = false }: { step?: number; live?: boolean }) {
  const id = useId()
  const paint = (name: string) => `url(#${id}${name})`
  const active = Math.max(0, Math.min(3, step))
  const sheets = [
    { x: -88, y: -14, fill: paint('ink'), stroke: 'none' },
    { x: -75, y: -32, fill: paint('slate'), stroke: 'none' },
    { x: -62, y: -50, fill: paint('edge'), stroke: 'none' },
    { x: -49, y: -68, fill: paint('paper'), stroke: '#d3d2cb' },
  ]
  return <svg className={'sdd-trace' + (live ? ' live' : '')} viewBox="0 0 360 174" fill="none" aria-hidden>
    <defs>
      <linearGradient id={id + 'paper'} x1=".25" y1="0" x2=".75" y2="1">
        <stop stopColor="white"/><stop offset="1" stopColor="#f5f4ef"/>
      </linearGradient>
      <linearGradient id={id + 'ink'} x2="1" y2=".6">
        <stop stopColor="#41423f"/><stop offset="1" stopColor="#191a18"/>
      </linearGradient>
      <linearGradient id={id + 'slate'} x2="1" y2=".6">
        <stop stopColor="#dcdbd4"/><stop offset="1" stopColor="#c7c6be"/>
      </linearGradient>
      <linearGradient id={id + 'edge'} x1=".1" y1="0" x2=".86" y2=".68">
        <stop stopColor="#ff8852"/><stop offset="1" stopColor="#f44d17"/>
      </linearGradient>
      <filter id={id + 'shade'} x="-35%" y="-50%" width="180%" height="210%">
        <feDropShadow dx="2" dy="7" stdDeviation="6" floodColor="#3f2b10" floodOpacity=".12"/>
      </filter>
    </defs>
    <g transform="translate(182 90) matrix(1 -.41 .9 .61 0 0)">
      <path d="M-116 -68H102M-92 66H114" stroke="#d0cfc7" strokeWidth=".9"/>
      {sheets.slice(0, 3).map((s, i) => (
        <rect key={i} x={s.x} y={s.y} width="144" height="84" rx="7"
          fill={i === active ? paint('edge') : s.fill}
          filter={i === 0 ? paint('shade') : undefined}
          opacity={i <= active || active === 3 ? 1 : .55}/>
      ))}
      <g className="sdd-sheet" strokeLinecap="round">
        <rect x={sheets[3].x} y={sheets[3].y} width="144" height="84" rx="7"
          fill={sheets[3].fill} stroke={sheets[3].stroke} filter={paint('shade')}/>
        <path d="M-32 -50H6M14 -50H32M-32 -36H48M-32 -24H20M-32 -12H38M-32 0H-2" stroke="#282926" strokeWidth="3.2"/>
        <path d="M28 -24H56M6 0H34" stroke="var(--ember)" strokeWidth="3.2"/>
        <circle cx="64" cy="-50" r="3.2" fill="var(--ember)"/>
        <path d="M-32 -36v36" stroke="#dad9d1" strokeWidth="1.2"/>
      </g>
    </g>
  </svg>
}
