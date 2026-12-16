import { useEffect, useRef } from 'react'

const {cos,sin,exp,PI} = Math
const ink = '#181a1e'
const accent = '#fc501c'

// The artwork uses a shared oblique axis. It illustrates the signals, not measured data.
function paint(ctx:CanvasRenderingContext2D, figure:number, phase:number) {
  ctx.clearRect(0,0,1200,500)
  ctx.save()
  ctx.translate(817,250)
  ctx.rotate(-.38)
  ctx.lineCap='round'
  const trace = (color:string, weight:number, alpha:number, start:number, end:number, fn:(x:number)=>number) => {
    ctx.beginPath()
    ctx.lineWidth=weight
    ctx.strokeStyle=color
    ctx.globalAlpha=alpha
    for(let x=start;x<=end;x+=2) ctx.lineTo(x,fn(x))
    ctx.stroke()
  }
  const pin = (x:number,y:number,color=accent) => {
    ctx.globalAlpha=1
    ctx.beginPath()
    ctx.arc(x,y,6.4,0,PI*2)
    ctx.fillStyle=color
    ctx.fill()
    ctx.lineWidth=2
    ctx.strokeStyle='#fbfaf7'
    ctx.stroke()
  }
  if(figure===0){
    const wave = (x:number, offset:number) => {
      const radius=145*exp(-((x/230)**2))
      return radius*sin(x/54 + offset*1.22 + phase - .46)
    }
    for(let i=-21;i<=21;i++) {
      const offset=i/21
      trace(ink, .9, .32+.55*Math.abs(offset), -686, 490, x=>wave(x,offset))
    }
    const sample = (x:number)=>wave(x,.08)
    trace('#faf9f6',4,.82,-686,490,sample)
    trace(accent,2,1,-686,490,sample)
    pin(-53,sample(-53))
    pin(93,sample(93))
  } else if(figure===1) {
    const impulse = (x:number) => {
      const u=(x/23)*(1+.22*phase)
      return -198*(u===0?1:sin(u)/u)*(.54+.46*cos(PI*x/495))
    }
    for(let z=0;z<=24;z++) trace(ink,.8,.55,-720,494,x=>impulse(x-1.25*z)+z*1.6)
    for(let x=-464;x<=464;x+=16) {
      ctx.beginPath()
      ctx.moveTo(x,0)
      ctx.lineTo(x,impulse(x))
      ctx.lineWidth=1.25
      ctx.strokeStyle=x===0?accent:ink
      ctx.globalAlpha=.72
      ctx.stroke()
      ctx.beginPath()
      ctx.arc(x,impulse(x),x===0?5:2.7,0,PI*2)
      ctx.fillStyle=x===0?accent:ink
      ctx.fill()
    }
    trace(accent,2.3,1,-686,494,impulse)
    pin(0,impulse(0))
  } else {
    for(let route=0;route<2;route++) {
      const path = (x:number,t:number)=>(131-route*29)*exp(-((x/265)**2))*sin(x/48+t*.39+route*(PI/2+phase)+.12)
      const color=route?accent:ink
      for(let i=-11;i<=11;i++) trace(color,.9,.55,-686,490,x=>path(x,i/11))
      trace(color,1.9,1,-686,490,x=>path(x,-1))
      pin(2,path(2,-1),color)
    }
  }
  ctx.restore()
}

export function Signal({figure,mark,label}:{figure:number;mark:string;label:string}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(()=>{
    const el=canvas.current!
    const context=el.getContext('2d')!
    const reduced=matchMedia('(prefers-reduced-motion: reduce)')
    let phase=0, target=0, frame=0
    function render() {
      const ratio = Math.min(2,window.devicePixelRatio)
      el.width=Math.round(el.clientWidth*ratio)
      el.height=Math.round(el.clientHeight*ratio)
      context.setTransform(el.width/1200,0,0,el.height/500,0,0)
      paint(context,figure,phase)
    }
    function step(){
      phase+=(target-phase)*.105
      const settled=Math.abs(target-phase)<.002
      if(settled)phase=target
      paint(context,figure,phase)
      frame=settled?0:requestAnimationFrame(step)
    }
    function follow(e:PointerEvent) {
      if(reduced.matches || e.pointerType==='touch')return
      target=e.type==='pointerleave'?0:(e.offsetX/el.clientWidth-.66)*2.5+(e.offsetY/el.clientHeight-.5)*.75
      if(!frame)frame=requestAnimationFrame(step)
    }
    render()
    const resize=new ResizeObserver(render)
    resize.observe(el)
    el.addEventListener('pointermove',follow)
    el.addEventListener('pointerleave',follow)
    return ()=>{
      resize.disconnect()
      cancelAnimationFrame(frame)
      el.removeEventListener('pointermove',follow)
      el.removeEventListener('pointerleave',follow)
    }
  },[figure])
  return <div className="signal-plate" role="img" aria-label={label+' · 示意图'}>
    <svg viewBox="0 0 1200 500" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <pattern id="scope-dots" width="11" height="11" patternUnits="userSpaceOnUse">
          <circle cx="2" cy="2" r=".61" fill="#827e73" opacity=".23"/>
        </pattern>
      </defs>
      <path d="M191 500L1200 97V500Z" fill="#f4f3ef"/>
      <path d="M191 500L1200 97V500Z" fill="url(#scope-dots)"/>
      <g fill="none" stroke="#252726" strokeWidth=".75">
        <path d="M191 500L1200 97M439 -10L611 332" opacity=".37"/>
        <path d="M817 28V472M397 250H1160" opacity=".23" strokeDasharray="3 5"/>
        <circle cx="817" cy="250" r="171" opacity=".21"/>
        <path d="M809 79H825M809 421H825M646 243V257M988 243V257" opacity=".6"/>
        <path d="M477 52H489M483 46V58M1115 381H1127M1121 375V387M512 420H524M518 414V426" opacity=".65"/>
      </g>
      <circle cx="611" cy="332" r="3.3" fill="#222"/>
    </svg>
    <span className="signal-outline">{mark}</span>
    <canvas ref={canvas} aria-hidden="true"/>
  </div>
}
