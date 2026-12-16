import { useId } from 'react'

// Three sheets share a projection so the revision marks and sheet edges stay aligned.
export function RevisionTrace({live=false}:{live?:boolean}) {
  const id=useId()
  const paint=(name:string)=>'url(#'+id+name+')'
  return <svg className={'rv-trace'+(live?' live':'')} viewBox="0 0 360 170" fill="none" aria-hidden>
    <defs>
      <linearGradient id={id+'paper'} x1=".3" y1="0" x2=".7" y2="1">
        <stop stopColor="white"/><stop offset="1" stopColor="#f6f5f0"/>
      </linearGradient>
      <linearGradient id={id+'ink'} x2="1" y2=".55">
        <stop stopColor="#4b4b48"/><stop offset="1" stopColor="#1a1a18"/>
      </linearGradient>
      <linearGradient id={id+'edge'} x1=".1" y1="0" x2=".86" y2=".68">
        <stop stopColor="#ff8751"/><stop offset="1" stopColor="#ff4e15"/>
      </linearGradient>
      <filter id={id+'shade'} x="-35%" y="-50%" width="180%" height="210%">
        <feDropShadow dx="2" dy="7" stdDeviation="6" floodColor="#3f2b10" floodOpacity=".13"/>
      </filter>
    </defs>
    <g transform="translate(180 86) matrix(1 -.41 .9 .61 0 0)">
      <path d="M-114 -64H98M-91 64H113" stroke="#cecec6" strokeWidth=".9"/>
      <rect x="-84" y="-24" width="146" height="88" rx="8" fill={paint('ink')} filter={paint('shade')}/>
      <rect x="-73" y="-44" width="146" height="88" rx="8" fill={paint('edge')}/>
      <g className="rv-sheet" strokeLinecap="round">
        <rect x="-62" y="-64" width="146" height="88" rx="8" fill={paint('paper')} stroke="#d3d2cb" filter={paint('shade')}/>
        <path d="M-46 -47H-14M-7 -47H11M-35 -35H37M-35 -23H-14M-6 -23H33M-35 -11H0M-46 2H-23" stroke="#2b2c29" strokeWidth="3.8"/>
        <path d="M40 -23H55M7 -11H32" stroke="var(--ember)" strokeWidth="3.8"/>
        <path d="M-48 -23h6M-48 -11h6m-3 -3v6" stroke="var(--ember)" strokeWidth="1.9"/>
      </g>
    </g>
  </svg>
}
