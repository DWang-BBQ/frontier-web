import { useLayoutEffect, useRef, useState } from 'react'
import { ArrowUp, ArrowUpRight, Copy, X } from 'lucide-react'
import { agents, type Finding, type Mode, type Review, type Turn } from './model'

const prompts = {
  ask:['修改前后行为有什么变化？','结合调用链判断是否误报','如何设计 UT 验证？'],
  plan:['给出最小修改方案','如何保持原行为并补齐边界测试？'],
}

interface Props {
  run:Review; item:Finding; turns:Turn[]; pending?:string; error?:string; retry?:{mode:Mode;question:string}
  send:(mode:Mode, text:string)=>void; close:()=>void; copy:(value:string)=>void
}

export function Discussion({run,item,turns,pending,error,retry,send,close,copy}:Props) {
  const [mode,set] = useState<Mode>('ask')
  const [draft,edit] = useState('')
  const bottom = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const dismiss = useRef<HTMLButtonElement>(null)
  const demo = run.id==='example'
  useLayoutEffect(()=>{
    const el=bottom.current
    if (el) el.scrollTop=el.scrollHeight
  },[turns.length,pending,error])
  useLayoutEffect(()=>{
    function key(e:KeyboardEvent) {
      if (e.key==='Escape'&&!e.isComposing&&!document.querySelector('.wb-overlay')) dismiss.current?.click()
    }
    window.addEventListener('keydown',key)
    return ()=>window.removeEventListener('keydown',key)
  },[])
  function submit(value:string) {
    if (pending || !value.trim()) return
    send(mode,value.trim());edit('');input.current?.focus({preventScroll:true})
  }
  return <aside className="rv-discussion" aria-label="与 Agent 讨论">
    <header>
      <div><img src="/frontier.svg" alt=""/><strong>{demo?'Frontier':agents[run.backend]}</strong><span>{demo?'示例讨论':'只读'}</span>
        <button ref={dismiss} aria-label="关闭讨论" onClick={close}><X size={18}/></button>
      </div>
    </header>
    <div className="rv-messages" ref={bottom} role="log">
      {!turns.length&&!pending&&<div className="rv-welcome">
        <h3>{mode==='ask'?'想先确认哪一点？':'准备怎么改？'}</h3>
        <p>{item.file||'位置待确认'}{item.line?' · L'+item.line:''}</p>
        {prompts[mode].map(q=><button key={q} onClick={()=>submit(q)}>{q}<ArrowUpRight size={14}/></button>)}
      </div>}
      {turns.map((turn,i)=><div className="rv-turn" key={i}>
        <p>{turn.question}</p>
        <header><img src="/frontier.svg" alt=""/>{turn.mode==='ask'?'Ask':'Plan'}
          <button title="复制答复" aria-label="复制答复" onClick={()=>copy(turn.answer)}><Copy size={13}/></button>
        </header>
        <div>{turn.answer}</div>
        {!demo&&!turn.hasDiff&&<small>未取得该版本的文件差异，本次仅参考报告与讨论。</small>}
      </div>)}
      {pending&&<div className="rv-turn"><p>{pending}</p><header><img className="rv-thinking" src="/frontier.svg" alt=""/>正在整理证据…</header></div>}
      {error&&<p role="alert" className="rv-error">{error}{retry&&<button onClick={()=>send(retry.mode,retry.question)}>重试</button>}</p>}
      {turns.at(-1)?.mode==='ask'&&!pending&&!error&&<button className="rv-small rv-follow" onClick={()=>{
        set('plan');send('plan',prompts.plan[0])
      }}>生成最小修改方案<ArrowUpRight size={14}/></button>}
    </div>
    <footer>
      <div className="rv-compose">
        <textarea ref={input} rows={2} maxLength={3000} aria-label="讨论内容" value={draft} onChange={e=>edit(e.target.value)}
          placeholder={mode==='ask'?'继续追问这条意见…':'描述修改目标与约束…'}
          onKeyDown={e=>{
            if (e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing) {e.preventDefault();submit(draft)}
          }}/>
        <div><div className="rv-modes" role="group" aria-label="讨论模式">
          <button aria-pressed={mode==='ask'} onClick={()=>set('ask')}>Ask</button>
          <button aria-pressed={mode==='plan'} onClick={()=>set('plan')}>Plan</button>
        </div>
          <button className="rv-send" disabled={!!pending||!draft.trim()} aria-label="发送" onClick={()=>submit(draft)}><ArrowUp size={16}/></button>
        </div>
      </div>
      <small>{demo?'离线预设答复 · 讨论保存在本机':mode==='ask'?'基于本次检视与对应版本回答':'仅生成方案，不修改代码'}</small>
    </footer>
  </aside>
}
