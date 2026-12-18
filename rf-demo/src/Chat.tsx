import { useLayoutEffect, useRef, useState, useContext } from 'react'
import { ArrowRight, ArrowUpRight, AudioLines, ChevronDown, FileCheck2, History, PenLine, ScanLine, SquarePen, Workflow } from 'lucide-react'
import { PROFILE_NAME } from './data'
import { icons } from './catalog'
import { Composer } from './Composer'
import { resolveIntent, suggest, type Draft } from './planning'
import { workflows, type Tool } from './runs'
import { TaskContext } from './taskContext'
import './chat.css'

const samples = [
  {label:'设计 FIR 滤波器', icon:AudioLines, text:'对比 63 和 95 抽头 FIR 的定点频响'},
  {label:'分析双路幅相', icon:ScanLine, text:'分析 LMBA 两路输入的幅度和相位关系'},
  {label:'审查代码', icon:FileCheck2, text:'对 ISS-048 分别做 Review 和 DT'},
]
const summaries:Record<Tool,string> = {
  fir:'可以先在仿真页调整采样率、截止频率和位宽，再对比浮点与定点频响。',
  cp:'在同一输入功率点对齐 LMBA 两路输入。默认以 A 路为参考，查看 B − A 的幅差与相差。',
  pa:'先对齐采集工况，再对照 DPD 前后的频谱、AM-AM 和 AM-PM 曲线。',
  sdd:'按 4 步推进：拆解需求规格、编写详细设计（含生命周期与防死锁契约）、先开分支生成代码变更，再输出 DT 行为用例。',
  review:'粘贴 CodeHub MR 链接，查看修改前后的行为变化。点开任一意见，可以追问证据或生成修改方案。',
  dt:'选择测试版本和用例范围后，可以单独查看 DT 结果与门禁结论。',
  graphify:'在示例架构图中选择一个模块，就能查看源码路径、上游调用方和下游依赖。',
  board:'先选择单板和工况。模拟加载固件前需要你确认。',
  logs:'选择一次射频 UT 运行，按事件级别和关键词查看异常前后的记录。',
}

interface Turn {
  text:string
  intent:string
  ticket:string
  answer:string
  drafts:Draft[]
}

function greeting() {
  const h = new Date().getHours()
  return h < 6 ? '夜深了' : h < 11 ? '早上好' : h < 14 ? '中午好' : h < 18 ? '下午好' : '晚上好'
}

function reply(drafts:Draft[],text:string) {
  if (!drafts.length) return /^(你好|hello|hi|嗨)[呀啊!！,.，。\s]*$/i.test(text)
    ? `你好，${PROFILE_NAME}。想做一次仿真，还是一起看看最近的 PR？输入 / 可以选择工具。`
    : '暂时没匹配到工作流。可以补充任务名、PR 或 DTS 编号，也可以输入 / 选择工具。'
  if (drafts.length === 1) return summaries[drafts[0].kind]
  if (drafts.every(d=>d.kind==='fir')) return '已按抽头数分成两组仿真。建议保持采样率、截止频率、窗函数和量化位宽一致，再对比两组频响。'
  if (drafts.length===2 && drafts[0].kind==='review' && drafts[1].kind==='dt')
    return 'Review 检查变更和风险片段，DT 验证测试用例。两项可以分别启动，建议使用同一个提交。'
  return '找到了 '+drafts.length+' 个相关工具。可以逐项打开，或转到工作流一起查看执行计划。'
}

interface Props {
  open:(draft:Draft,id:string)=>void
  plan:(intent:string)=>void
  showTask:(id:string)=>void
}

export function Chat({open,plan,showTask}:Props) {
  const tasks=useContext(TaskContext)
  const [threads,setThreads]=useState<Turn[][]>([[]])
  const [index,select]=useState(0)
  const [query,setQuery]=useState('')
  const history=threads[index]
  const hasMessages=history.length>0
  const thread=useRef<HTMLDivElement>(null)
  const dock=useRef<HTMLDivElement>(null)
  useLayoutEffect(()=>{
    const log=thread.current
    if(log) log.scrollTop=log.scrollHeight
  },[history])
  function edit(text:string) {
    setQuery(text)
    const input = dock.current?.querySelector('textarea')
    input?.focus({preventScroll:true})
    if (input?.value===text) input.setSelectionRange(text.length,text.length)
  }
  function switchChat(next:number) {
    if(next<0) {
      if(threads[0].length) setThreads([[],...threads])
      select(0)
    } else select(next)
    edit('')
  }
  function send(text:string) {
    const {ticket,intent}=resolveIntent(text,history.at(-1)?.intent)
    const task=tasks.find(t=>t.id===ticket)
    const drafts=ticket && !task ? [] : suggest(intent)
    const answer = ticket && !task ? '未找到 '+ticket+'。请核对编号，或点击加号选择 PR 或 DTS。' :
      task && drafts.length===0 ? task.title+' · '+task.status+'。'+(task.timeline[0]?.content || task.spec) : reply(drafts,text)
    const turn = {text, intent, ticket, answer, drafts}
    setThreads(threads.map((list,i)=>i===index ? [...list,turn] : list))
    setQuery('')
  }
  return <div className={'rf-chat'+(hasMessages?' in-thread':'')}>
    {(hasMessages || threads.length>1) && <header className="chat-actions">
      <label><History size={16}/>本次会话<ChevronDown size={13}/>
        <select aria-label="切换对话" value={index} onChange={e=>switchChat(Number(e.target.value))}>
          {threads.map((list,i)=><option key={i} value={i}>{list[0]?.text.slice(0,48) ?? '新对话'}</option>)}
        </select>
      </label>
      <button onClick={()=>switchChat(-1)}><SquarePen size={16}/>新对话</button>
    </header>}
    {hasMessages && <div ref={thread} className="chat-log" role="log" aria-label="对话记录">
      {history.map(({text,intent,ticket,answer,drafts},i)=><article className="chat-turn" key={i}>
        <div className="chat-question">
          <button aria-label="重新编辑问题" title="重新编辑问题" onClick={()=>edit(text)}><PenLine size={15}/></button>
          <p>{text}</p>
        </div>
        <div className="chat-reply">
          <h2><img alt="" src="/frontier.svg"/>Frontier <small>RF</small></h2>
          {ticket && tasks.some(t=>t.id===ticket) && <button className="chat-ticket" onClick={()=>showTask(ticket)}>{ticket}<ArrowUpRight size={14}/></button>}
          <p>{answer}</p>
          {drafts.length>0 && <>
            <div className="chat-links">{drafts.map(d=>{
              const Icon=icons[d.kind]
              return <button key={d.kind+'-'+d.taps} onClick={()=>open(d,ticket)}>
                <Icon size={17}/><span>打开{workflows[d.kind]}{d.taps!==undefined?' · '+d.taps+' 抽头':''}</span><ArrowUpRight size={16}/>
              </button>
            })}</div>
            <button className="chat-handoff" onClick={()=>plan(intent)}><Workflow size={15}/>转到工作流<ArrowRight size={15}/></button>
          </>}
        </div>
      </article>)}
    </div>}
    <div className="chat-dock" ref={dock}>
      {!hasMessages && <h1>{greeting()}，<span>{PROFILE_NAME}</span><svg aria-hidden="true" viewBox="0 0 28 28" fill="none" stroke="currentColor" strokeLinecap="round">
        <path d="M4 11 6 4M11 15 20 6M16 22 24 20"/>
      </svg></h1>}
      <Composer mode="chat" value={query} onChange={setQuery} onSubmit={send}
        placeholder={hasMessages?'继续提问，或输入 / 选择工具':'就从想法出发，输入 / 选择工具'}/>
      {!hasMessages && <div className="chat-starters">
        {samples.map(({icon:Icon,label,text})=><button key={label} onClick={()=>edit(text)}><Icon size={16}/>{label}</button>)}
      </div>}
    </div>
    <footer>本地演示 · 对话仅保留在当前页面</footer>
  </div>
}
