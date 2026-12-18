import { useContext, useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import { ChevronRight, Hash, Mic, Plus, RefreshCw, Slash, Sparkles, X } from 'lucide-react'
import { icons } from './catalog'
import { TaskContext } from './taskContext'
import { tools, workflows, type Tool } from './runs'
import { ComposerFrame, ComposerSubmit } from './ComposerFrame'

interface SharedProps {
  value: string
  onChange: (value:string) => void
  onSubmit: (text:string) => void
  placeholder?: string
  autoFocus?: boolean
}

interface ScopedComposer extends SharedProps {
  mode: 'scoped'
  scope: {
    label: string
    snippets: string[]
    inputRef?: RefObject<HTMLTextAreaElement | null>
    maxLength?: number
    busy?: boolean
    invalid?: boolean
    submitLabel?: string
  }
}

type Props = ScopedComposer | (SharedProps & {mode:'chat' | 'workflow';scope?:never})

const prompts: Record<Tool,string> = {
  fir: '对比 63 和 95 抽头 FIR 的频响',
  pa: '对比 PA 曲线，定位 DPD 异常',
  cp: '分析 LMBA 双路输入的幅度和相位关系',
  sdd: '从需求开始生成 SDD 详设',
  review: '审查代码变更，给出 Review 建议',
  dt: '运行 DT 门禁，汇总失败用例',
  graphify: '用 Graphify 查看代码架构',
  board: '执行射频 UT',
  logs: '分析射频 UT 日志',
}
const examples = [prompts.cp, prompts.fir, '对 ISS-048 分别做 Review 和 DT']
const command = (tool:Tool)=>tool==='board' ? 'ut' : tool
const menuTitles = { context:'添加上下文', tools:'选择工具', tasks:'关联 PR / DTS', examples:'提问示例', mic:'模拟语音输入', voice:'语音示例' }
type Panel = keyof typeof menuTitles
const shortcuts = [
  { panel:'tools', Icon:Slash }, { panel:'tasks', Icon:Hash }, { panel:'examples', Icon:Sparkles },
] as const

function Wave() {
  return <svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" aria-hidden>
    <path d="M3 11v2m3-5v8m3-11v14m3-12v10m3-14v18m3-13v8m3-6v4"/>
  </svg>
}

// Both voice actions are local interaction samples. No microphone or speech service is used.
function VoiceSample({dictating, insert}:{dictating:boolean; insert:(text:string)=>void}) {
  const [index, setIndex] = useState(dictating ? 1 : 0)
  const [length, setLength] = useState(1)
  const text = examples[index]
  const animate = dictating && !matchMedia('(prefers-reduced-motion: reduce)').matches
  useEffect(()=>{
    if (!animate) return
    let i = 0
    const timer = window.setInterval(()=>{
      setLength(++i)
      if (i >= text.length) clearInterval(timer)
    },55)
    return ()=>clearInterval(timer)
  },[text,animate])
  return <div className="rf-sample">
    <small><Wave/>{dictating ? '模拟听写 · 未启用麦克风' : '本地示例 · 语音转写预览'}</small>
    <p>{animate ? text.slice(0,length) : text}</p>
    <div>
      <button type="button" onClick={()=>{setLength(1);setIndex((index+1)%examples.length)}}><RefreshCw size={14}/>换一条</button>
      <button type="button" onClick={()=>insert(text)}>插入文字</button>
    </div>
  </div>
}

export function Composer({value,onChange,onSubmit,mode,placeholder,autoFocus,scope}:Props) {
  const root = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  useImperativeHandle(scope?.inputRef, () => input.current!, [])
  const nextCaret = useRef<number | null>(null)
  const popup = useRef<HTMLDivElement>(null)
  const id = useId()
  const tasks = useContext(TaskContext)
  const [panel,setPanel] = useState<Panel>()
  const [insertError,setInsertError] = useState(false)
  const [active,setActive] = useState(0)
  const [slash,setSlash] = useState<{start:number; end:number; query:string}>()
  const ready = !!value.trim() && !scope?.busy && !scope?.invalid
  const submitLabel = mode === 'workflow' ? '生成计划' : scope?.submitLabel ?? '发送'
  const filter = slash?.query ?? ''
  const exact = tools.find(k=>command(k)===filter)
  const matches = exact ? [exact] : tools.filter(k=>[k,command(k),workflows[k],prompts[k]].join(' ').toLowerCase().includes(filter))

  useLayoutEffect(()=>{
    if (nextCaret.current !== null) {
      input.current?.setSelectionRange(nextCaret.current, nextCaret.current)
      nextCaret.current = null
    }
  },[value,panel])

  useLayoutEffect(()=>{
    const el = input.current!
    const resize = () => {
      el.style.height = 'auto'
      if (!el.value) {
        el.placeholder = placeholder ?? '描述你的想法，或输入 / 选择工具'
        if (el.scrollHeight > el.clientHeight) el.placeholder = mode==='scoped' ? '输入内容…' : mode==='chat' ? '就从想法出发…' : '描述你的目标…'
      }
      el.style.height = el.scrollHeight+'px'
    }
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(root.current!)
    return ()=>observer.disconnect()
  },[value,placeholder,mode])

  useLayoutEffect(()=>{
    if (!panel) return
    const el = popup.current!
    const locate = () => {
      const bounds = root.current!.getBoundingClientRect()
      const viewport = window.visualViewport
      const top = viewport?.offsetTop ?? 0
      const header = root.current!.closest('.rf-thread')?.querySelector('.rf-thread-head')
      const above = bounds.top - Math.max(top + 76, (header?.getBoundingClientRect().bottom ?? 0) + 10)
      const below = top + (viewport?.height ?? window.innerHeight) - bounds.bottom - 20
      const abovePreferred = !!header || ((mode==='scoped' || below < 310) && above > below)
      el.dataset.side = abovePreferred ? 'above' : 'below'
      el.style.maxHeight = Math.min(310,Math.max(94, abovePreferred ? above : below))+'px'
    }
    const dismiss = (event:Event) => {
      if (!root.current?.contains(event.target as Node)) setPanel(undefined)
    }
    const leave = () => setPanel(undefined)
    locate()
    document.addEventListener('pointerdown',dismiss)
    document.addEventListener('focusin',dismiss)
    window.addEventListener('scroll',locate,true)
    window.addEventListener('resize',locate)
    window.addEventListener('popstate',leave)
    window.visualViewport?.addEventListener('resize',locate)
    return ()=>{
      document.removeEventListener('pointerdown',dismiss)
      document.removeEventListener('focusin',dismiss)
      window.removeEventListener('scroll',locate,true)
      window.removeEventListener('resize',locate)
      window.removeEventListener('popstate',leave)
      window.visualViewport?.removeEventListener('resize',locate)
    }
  },[panel,value,mode])

  useLayoutEffect(()=>{
    if (panel==='tools') popup.current?.querySelector('[aria-selected=true]')?.scrollIntoView({block:'nearest'})
  },[panel,active])

  function show(next?:Panel) {
    setInsertError(false)
    setActive(0)
    setSlash(undefined)
    setPanel(next)
    if (next==='tools') input.current?.focus()
  }
  function close() {
    show()
    input.current?.focus({preventScroll:true})
  }
  function edit(el:HTMLTextAreaElement) {
    onChange(el.value)
    if (scope) {
      show()
      return
    }
    const end=el.selectionStart
    const match=el.value.slice(0,end).match(/(?:^|[\s，。、：])\/([\w\u4e00-\u9fff]*)$/)
    show(match?'tools':undefined)
    if (match) setSlash({start:end-match[1].length-1,end,query:match[1].toLowerCase()})
  }
  function insert(text:string) {
    const el=input.current!
    const ticket = panel==='tasks' && value.match(/\b(?:REQ|ISS)-\d+\b/i)
    const start = ticket ? ticket.index! : slash?.start ?? el.selectionStart
    const end = ticket ? start+ticket[0].length : slash?.end ?? el.selectionEnd
    const before=value.slice(0,start), after=value.slice(end)
    const prefix = before && !/\s$/.test(before) ? ' ' : ''
    const suffix = (!after && panel==='tasks') || (after && !/^\s/.test(after)) ? ' ' : ''
    const result=before+prefix+text+suffix
    const next = result+after
    if (scope?.maxLength && next.length > scope.maxLength) {
      setInsertError(true)
      return
    }
    nextCaret.current = result.length
    onChange(next)
    close()
  }
  function submit() {
    if (!ready) return
    close()
    onSubmit(scope ? value : value.trim())
  }
  function keyDown(e:KeyboardEvent<HTMLTextAreaElement>) {
    if (e.nativeEvent.isComposing || e.keyCode===229) return
    if (panel==='tools' && matches.length) {
      if (e.key==='ArrowDown'||e.key==='ArrowUp') {
        e.preventDefault()
        setActive((active+(e.key==='ArrowDown'?1:-1)+matches.length)%matches.length)
        return
      }
      if ((e.key==='Enter'||e.key==='Tab')&&!e.shiftKey) {
        e.preventDefault()
        insert(prompts[matches[active]])
        return
      }
    }
    if (e.key==='Enter'&&!e.shiftKey) {
      e.preventDefault()
      if (panel!=='tools') submit()
    }
  }
  const toggle = (next:Panel)=>panel===next ? close() : show(next)
  const contextLabel = scope ? '快捷输入' : '添加上下文'
  return <ComposerFrame data-compact={scope ? true : undefined} ref={root} onKeyDown={e=>{
    if(e.key==='Escape'&&panel&&!e.nativeEvent.isComposing){e.stopPropagation();close()}
  }}>
    <button type="button" className="rf-disk" aria-label={contextLabel} title={contextLabel} aria-expanded={!!panel && panel!=='mic' && panel!=='voice'}
      onClick={()=>toggle(scope ? 'examples' : 'context')}><Plus size={20} strokeWidth={1.65}/></button>
    <textarea ref={input} rows={1} autoFocus={autoFocus} value={value} onChange={e=>edit(e.currentTarget)} onKeyDown={keyDown}
      aria-label={scope?.label ?? '描述目标'} maxLength={scope?.maxLength} aria-invalid={scope?.invalid || undefined}
      aria-controls={panel==='tools'?id:undefined} aria-autocomplete={scope ? undefined : 'list'}
      aria-activedescendant={panel==='tools' && matches.length ? id+'-'+active:undefined}/>
    {!scope && <button type="button" className="rf-disk" aria-label="模拟语音输入" title="模拟语音输入" aria-expanded={panel==='mic'}
      onClick={()=>toggle('mic')}><Mic size={18} strokeWidth={1.65}/></button>}
    {ready || scope
      ? <ComposerSubmit action={submitLabel} disabled={!ready} busy={scope?.busy} onSend={submit}/>
      : <button type="button" className="rf-disk rf-send" aria-label="语音示例" title="语音示例"
          onClick={()=>toggle('voice')}><Wave/></button>}
    {panel && <div className="rf-pop" data-panel={panel} ref={popup}>
      <div className="rf-pop-title">{scope ? contextLabel : menuTitles[panel]}<button type="button" aria-label="关闭菜单" onClick={close}><X size={15}/></button></div>
      {panel==='context' && shortcuts.map(({panel,Icon})=><button key={panel} type="button" onClick={()=>show(panel)}>
        <Icon size={16}/><span>{menuTitles[panel]}</span><ChevronRight size={15}/>
      </button>)}
      {panel==='tools' && <div role="listbox" id={id} aria-label="工具">
        {matches.map((k,i)=>{
          const Icon=icons[k]
          return <button key={k} type="button" id={id+'-'+i} role="option" tabIndex={-1} aria-selected={active===i}
            onMouseDown={e=>e.preventDefault()} onClick={()=>insert(prompts[k])}>
            <Icon size={17}/><span>{workflows[k]}</span><code>/{command(k)}</code>
          </button>
        })}
        {!matches.length && <p role="status">未找到工具，按 Esc 继续输入</p>}
      </div>}
      {panel==='tasks' && tasks.map(t=><button type="button" key={t.id} onClick={()=>insert(t.id)}>
        <code>{t.id}</code><span>{t.title}</span>
      </button>)}
      {panel==='tasks' && !tasks.length && <p role="status">没有可关联的 PR 或 DTS</p>}
      {panel==='examples' && (scope?.snippets ?? examples).map(q=><button type="button" key={q} onClick={()=>insert(q)}>{q}</button>)}
      {insertError && <p role="status">插入后将超过字数限制，请先精简内容。</p>}
      {(panel==='mic'||panel==='voice') && <VoiceSample key={panel} dictating={panel==='mic'} insert={insert}/>}
    </div>}
  </ComposerFrame>
}
