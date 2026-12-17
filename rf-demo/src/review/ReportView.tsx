import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowUpRight, Check, ChevronDown, ChevronLeft, ChevronRight, Copy, GitCompareArrows, GitPullRequest, MessageCircle, MessageSquare, Route } from 'lucide-react'
import { api, getReport, request, saveExample } from './api'
import { agents, decisions, exampleAnswer, history, lastDecision, recommendation, states, type Action, type Behavior, type Decision, type Finding, type Mode, type Report, type Review, type Turn } from './model'
import { Discussion } from './Discussion'
import { RevisionTrace } from './RevisionTrace'

const severity:Record<string,string> = {critical:'严重',major:'重要',minor:'一般',suggestion:'建议'}
const risk:Record<string,string> = {HIGH:'高风险',MEDIUM:'中风险',LOW:'低风险'}
const verdict:Record<string,string> = {uncertain:'复核存疑',skipped:'跳过复核',confirmed:'复核确认',downgraded:'复核降级',rejected:'复核驳回'}
const views = ['检视意见','行为变化','完整报告']

function Headline({run,report}:{run:Review;report:Report}) {
  const example=run.id==='example'
  const high=report.issues.filter(i=>i.severity==='major'||i.severity==='critical').length
  const scope=report.behaviors.length?'对比了 '+report.behaviors.length+' 个行为场景，':''
  const counts=scope+(report.issues.length?'发现 '+report.issues.length+' 条意见'+(high?'，其中 '+high+' 条需优先关注。':'。'):'暂无检视意见。')
  const riskLabel=[risk[report.riskLevel||''], report.riskScore!=null && report.riskScore+'/100'].filter(Boolean).join(' ')
  return <header className="rv-hero">
    <div>
      <div className="rv-kicker" title={run.base+' → '+run.head}><GitPullRequest size={16}/><span>{run.project}</span><b>!{run.iid}</b>
        {run.task&&<span>{run.task}</span>}
      </div>
      <h1>{run.title}</h1>
      <p className="rv-verdict">
        <strong data-state={run.stale||run.status==='partial'?'incomplete':run.recommendation}>{recommendation(run)}</strong>
        <span>{example?report.summary:counts}</span>
      </p>
      <p className={example?'rv-meta':'rv-meta real'}>
        {riskLabel&&<span>{riskLabel}</span>}
        <span>{states[run.status]}{!example?' · '+agents[run.active||run.backend]:''}{report.fallbackTriggered?'（已回退）':''}</span>
        <code>{run.base.slice(0,8)} → {run.head.slice(0,8)}</code>
      </p>
    </div>
    <RevisionTrace/>
  </header>
}

function CodeLine({text}:{text:string}) {
  const tokens=text.split(/(\b(?:if|return|else|true|false|const|static|int|void|struct|switch|case|while|NULL)\b|\b[A-Z_]{2,}\b|\b\w+(?=\())/g)
  return <>{tokens.map((part,index)=>index%2===0?part:
    <span className={/^[A-Z_]+$/.test(part)?'rv-const':tokens[index+1]?.startsWith('(')?'rv-fn':'rv-keyword'} key={index}>{part}</span>)}</>
}

// Only present a diff when both versions are available. A report quote is one-sided.
function Evidence({item}:{item:Finding}) {
  const lines=item.diff??item.quote.split('\n').map(s=>' '+s)
  const first=item.line
  return <div className="rv-evidence">
    <pre className={item.diff?undefined:'rv-quote'} aria-label={item.diff?'代码差异':'代码引用'}><code>{lines.map((line,index)=>{
      const flag=line.charAt(0)
      const before=item.diff?.slice(0,index)
      const old=first&&before&&flag!=='+'?first+before.filter(s=>!s.startsWith('+')).length:''
      const next=first&&flag!=='-'?first+(before?.filter(s=>!s.startsWith('-')).length??index):''
      return <span key={index} className="rv-code-line" data-change={flag}>
        {item.diff&&<span className="rv-num">{old}</span>}
        <span className="rv-num">{next}</span>
        <span className="rv-sign">{flag}</span>
        <span><CodeLine text={line.slice(1)}/></span>
      </span>
    })}</code></pre>
    {!['exact','reanchored'].includes(item.binding)&&<small>引用位置尚未核实</small>}
  </div>
}

function Scenario({row}:{row:Behavior}) {
  return <>{row.title||row.scenario||'场景未命名'}
    {row.scenario&&<code className="rv-scenario">{row.id}{row.scenario!==row.title?' · '+row.scenario:''}</code>}
  </>
}

function Compare({row}:{row:Behavior}) {
  return <section className="rv-compare">
    <h4><Scenario row={row}/></h4>
    <p><small>修改前</small>{row.before||'报告未提供'}</p>
    <p><small>当前 MR</small>{row.after||'报告未提供'}</p>
    {row.delta&&<p><small>影响</small>{row.delta}</p>}
  </section>
}

type Open=(id:string,anchor?:string)=>void

function Behaviors({report,open}:{report:Report;open:Open}) {
  if(!report.behaviors.length) return <p className="rv-hint">报告没有提供行为对比。</p>
  return <table className="rv-matrix" aria-label="按场景对照基线和当前 MR 的行为">
    <thead><tr><th>场景</th><th>修改前</th><th>修改后 · 当前 MR</th><th>影响</th></tr></thead>
    <tbody>{report.behaviors.map(b=><tr key={b.id}>
      <th scope="row" title={b.id}><Scenario row={b}/>
        <div className="rv-refs">{report.issues.filter(i=>i.behaviors.includes(b.id)).map(i=>{
          const anchor=JSON.stringify([b.id,i.id])
          return <button key={i.id} title={[i.reason,i.file].filter(Boolean).join(' · ')}
            data-anchor={anchor} onClick={()=>open(i.id,anchor)}>
            <MessageSquare size={13}/>讨论 <code>{i.id}</code><ArrowUpRight size={12}/>
          </button>
        })}</div>
      </th>
      <td data-label="修改前">{b.before||'报告未提供'}</td>
      <td data-label="当前 MR">{b.after||'报告未提供'}</td>
      <td data-label="影响">{b.delta||'报告未提供'}</td>
    </tr>)}</tbody>
  </table>
}

function Filename({item,copy}:{item:Finding;copy:(v:string)=>void}) {
  if (!item.file) return <span className="rv-filename">位置待确认</span>
  const split=Math.max(item.file.lastIndexOf('/'),item.file.lastIndexOf('\\'))+1
  return <button className="rv-filename" title="复制文件路径" aria-label={'复制文件路径 '+item.file}
    onClick={()=>copy(item.file)}>
    <code><span>{item.file.slice(0,split)}</span>{item.file.slice(split)}</code>
    {item.line&&<span>· {item.side==='old'?'基线 ':''}L{item.line}</span>}
    <Copy size={13}/>
  </button>
}

function Risk({item}:{item:Finding}) {
  return <span className="rv-severity" data-severity={item.severity}>{severity[item.severity]||item.severity||'待核实'}</span>
}
function Mark({item,decision,update}:{item:Finding;decision?:Decision;update:(v:Decision)=>void}) {
  const [note,edit] = useState('')
  const [writing,write] = useState(false)
  function save(value:Decision['value']) {
    update({issue:item.id,value,note:value==='dismissed'?note.trim():''})
    write(false)
  }
  return <>
    <label className="rv-select rv-mark">
      {decision?.value==='accepted'&&<Check size={14}/>}{decision?decisions[decision.value]:'待确认'}<ChevronDown size={14}/>
      <select aria-label={item.id+' 处理状态'} value={writing?'dismissed':decision?.value||'pending'} onChange={e=>{
        const v = e.target.value as Decision['value']
        if (v==='dismissed') write(true)
        else save(v)
      }}>
        {Object.entries(decisions).map(([k,v])=><option key={k} value={k}>{v}</option>)}
      </select>
    </label>
    {writing?<form className="rv-note" onSubmit={e=>{e.preventDefault();if(note.trim())save('dismissed')}}>
      <input required autoFocus maxLength={500} aria-label="误报原因" placeholder="记录误报原因" value={note} onChange={e=>edit(e.target.value)}/>
      <button disabled={!note.trim()}>保存</button><button type="button" onClick={()=>write(false)}>取消</button>
    </form>:decision?.note&&<p className="rv-note">误报原因 · {decision.note}</p>}
  </>
}

function Coverage({data}:{data:Report['coverage']}) {
  if(!data) return null
  return <section className="rv-coverage" aria-label="检视范围与 UT 证据">
    <dl>
      {data.checks&&<div><dt>特性检查</dt><dd>{data.checks.join(' / ')}</dd></div>}
      {data.required&&<div><dt>有 UT 引用或建议的必选场景</dt><dd>{data.required.join(' / ')}</dd></div>}
      {data.suggested!=null&&<div><dt>有 UT 建议的场景</dt><dd>{data.suggested}</dd></div>}
      {data.cited!=null&&<div><dt>有已核实测试引用的场景</dt><dd>{data.cited}</dd></div>}
    </dl>
    <p>同一场景可能同时有测试引用和建议。测试执行情况与结果需另行核实。</p>
    {!!data.missing?.length&&<details>
      <summary>缺少 {data.missing.length} 项特性检查<ChevronDown size={13}/></summary>
      <ul>{data.missing.map(key=><li key={key}><code>{key}</code></li>)}</ul>
    </details>}
  </section>
}

function Document({run,report}:{run:Review;report:Report}) {
  const [md,set] = useState('')
  const file=run.files.find(f=>f.endsWith('.md'))
  useEffect(()=>{
    if(!file) return
    const controller = new AbortController()
    fetch(api+'/'+run.id+'/files/'+file,{signal:controller.signal}).then(res=>{
      if(!res.ok) throw new Error()
      return res.text()
    }).then(set).catch(()=>set('暂时无法读取报告。'))
    return ()=>controller.abort()
  },[file,run.id])
  return <div className="rv-document">
    <Coverage data={report.coverage}/>
    {file?<pre>{md||'正在读取报告…'}</pre>:<>
      <h2>检视意见</h2>
      {!report.issues.length&&<p>{report.summary||'此运行未生成 Markdown 报告。'}</p>}
      {report.issues.map(i=><section key={i.id}>
        <h3>{i.reason}</h3><code>{i.id} · {i.file}{i.line?' · L'+i.line:''}</code>
        {i.proof&&<p>{i.proof}</p>}<p>{i.suggestion}</p>
      </section>)}
      {!!report.behaviors.length&&<><h2>行为变化</h2>
        {report.behaviors.map(b=><Compare key={b.id} row={b}/>)}
      </>}
    </>}
  </div>
}

type ChatStatus = {pending?:string;error?:string;retry?:{mode:Mode;question:string}}


interface FindingProps {
  item:Finding; report:Report; focus?:boolean; open:Open
  update:(d:Decision)=>void; copy:(v:string)=>void
}
function FindingBody({item:i,report,focus,open,update,copy}:FindingProps) {
  const [showEvidence,reveal] = useState(false)
  const related=report.behaviors.filter(b=>i.behaviors.includes(b.id))
  const count=history(report.actions,i.id).length
  const decision=lastDecision(report.actions,i.id)
  return <div className="rv-finding">
    {focus&&<div className="rv-context">
      <Risk item={i}/><code>{i.id}</code><Filename item={i} copy={copy}/>
    </div>}
    {focus&&<h2>{i.reason||i.suggestion||'检视意见'}</h2>}
    {focus&&<button className="rv-evidence-toggle" aria-expanded={showEvidence} onClick={()=>reveal(!showEvidence)}>
      <GitCompareArrows size={15}/>{showEvidence?'收起检视详情':'查看检视详情'}<ChevronDown size={13}/>
    </button>}
    <div className="rv-explanation">
    {i.quote&&<Evidence item={i}/>}
    {i.suggestion&&<p className="rv-suggestion"><strong>建议</strong><span>{i.suggestion}</span>
      <button title="复制建议" aria-label="复制建议" onClick={()=>copy(i.suggestion)}><Copy size={14}/></button>
    </p>}
    <div className="rv-notes">
      {related.length>0&&<details open={focus}>
        <summary><GitCompareArrows size={15}/>行为变化<ChevronDown size={13}/></summary>
        {related.map(row=><Compare key={row.id} row={row}/>)}
      </details>}
      <details>
        <summary><Route size={14}/>{verdict[i.verdict||'']||(i.proof?'触发路径':'来源信息')}
          {i.confidence!=null&&<span>· 置信度 {i.confidence.toFixed(2)}</span>}<ChevronDown size={13}/></summary>
        {i.suppressed&&<p>此意见未列入 MR 评论载荷，请人工复核。</p>}
        {i.proof&&<p>{i.proof}</p>}
        <code>{i.id} · {i.file||'未定位文件'}{i.line?' · L'+i.line:''}</code>
      </details>
    </div>
    <footer>
      {!focus&&<button className="rv-talk" data-anchor={i.id} onClick={()=>open(i.id)}>
        <MessageCircle size={15}/>{count?'继续讨论 · '+count:'与 Agent 讨论'}</button>}
      {i.pending&&(!decision||decision.value==='pending')&&<small>需人工复核</small>}
      <Mark item={i} decision={decision} update={update}/>
    </footer>
    </div>
  </div>
}

function Findings({report,run,open,update,copy,expanded,toggle}:Omit<FindingProps,'item'> & {
  run:Review; expanded:string;toggle:(id:string)=>void
}) {
  if(!report.issues.length) return <p className="rv-hint">{run.status==='completed'?'报告中没有检视意见。':'检视未完成，暂无可展示的意见。'}</p>
  return <div className="rv-findings">
    {report.issues.map(i=>{
      const show=expanded===i.id
      const decision=lastDecision(report.actions,i.id)
      return <article className="rv-item" key={i.id}>
        <header className="rv-row">
          <button className="rv-toggle" aria-expanded={show} onClick={()=>toggle(show?'':i.id)}>
            <span className="rv-identity"><Risk item={i}/><code>{i.id}</code></span>
            <span className="rv-reason">{i.reason||i.suggestion||'检视意见'}</span>
            {!show&&(decision&&decision.value!=='pending'?<small>{decisions[decision.value]}</small>:i.pending&&<small>需人工复核</small>)}
            <ChevronDown size={16}/>
          </button>
          <Filename item={i} copy={copy}/>
        </header>
        {show&&<FindingBody item={i} report={report} open={open} update={update} copy={copy}/>}
      </article>
    })}
  </div>
}

interface Props {run:Review;copy:(value:string)=>void;stages:ReactNode}

export function ReportView({run,copy,stages}:Props) {
  const [report,setReport] = useState<Report>()
  const [error,fail] = useState('')
  const [tab,select] = useState(0)
  const [expanded,toggle] = useState('')
  const [selected,choose] = useState('')
  const [jobs,setJobs] = useState<Record<string,ChatStatus>>({})
  const actions = useRef<Action[]>([])
  const position = useRef(0)
  const origin = useRef('')
  const shell = useRef<HTMLDivElement>(null)
  const demo = run.id==='example'
  const index = report?.issues.findIndex(item=>item.id===selected)??-1
  const active = report?.issues[index]
  useEffect(()=>{
    let here = true
    getReport(run.id).then(data=>{
      if (!here) return
      actions.current=data.actions
      setReport(data)
      if(data.issues.length<=3) {
        const first=data.issues.find(i=>i.severity==='critical')??data.issues.find(i=>i.severity==='major')??data.issues[0]
        toggle(first?.id??'')
      }
    }).catch(err=>{if(here) fail(err.message)})
    return ()=>{here=false}
  },[run.id])
  function add(a:Action) {
    const next = [...actions.current,a]
    if (demo) saveExample(next)
    actions.current=next
    setReport(r=>r?{...r,actions:next}:r)
  }
  function close() {
    choose('')
    requestAnimationFrame(()=>{
      window.scrollTo(0,position.current)
      shell.current?.querySelector<HTMLButtonElement>('[data-anchor="'+CSS.escape(origin.current)+'"]')?.focus({preventScroll:true})
    })
  }
  function open(id:string,anchor=id) {
    position.current=window.scrollY
    origin.current=anchor
    choose(id)
    window.scrollTo(0,0)
  }
  async function update(d:Decision) {
    fail('')
    try { add(demo?d:await request<Decision>('/'+run.id+'/decision',d)) }
    catch(err){fail((err as Error).message)}
  }
  async function send(mode:Mode, question:string) {
    if(!active || jobs[active.id]?.pending) return
    const item=active
    const body={issue:item.id,mode,question}
    const change=(status:ChatStatus)=>setJobs(prev=>({...prev,[item.id]:status}))
    change({pending:question})
    try {
      add(demo?{...body,answer:exampleAnswer(item,mode,question),hasDiff:false}
        :await request<Turn>('/'+run.id+'/discuss',body))
      change({})
    } catch(err){change({error:(err as Error).message,retry:body})}
  }

  if(!report) return <p role="status">{error||'正在读取报告…'}</p>
  const props={report,update,open,copy}
  const move=(delta:number)=>{
    const item=report?.issues[index+delta]
    if(item) {choose(item.id);window.scrollTo(0,0)}
  }
  return <div ref={shell} className={'rv-report'+(active?' discussing':'')}>
    <Headline run={run} report={report}/>
    {run.error&&<p className="rv-error">{run.error}</p>}
    {error&&<p className="rv-error" role="alert">{error}</p>}
    {active?<div className="rv-split">
      <section className="rv-reading">
        <nav className="rv-switch" aria-label="切换检视意见">
          <button onClick={close}><ChevronLeft size={15}/>返回{views[tab]}</button>
          <span>{index+1} / {report.issues.length}</span>
          <button disabled={!index} aria-label="上一条意见" onClick={()=>move(-1)}><ChevronLeft size={17}/></button>
          <button disabled={index===report.issues.length-1} aria-label="下一条意见" onClick={()=>move(1)}><ChevronRight size={17}/></button>
        </nav>
        <FindingBody {...props} key={active.id} item={active} focus/>
      </section>
      <Discussion key={active.id} item={active} run={run} turns={history(report.actions,active.id)}
        {...jobs[active.id]} close={close} send={send} copy={copy}/>
    </div>:<>
      <div className="rv-tabs" role="group" aria-label="检视视图">
        {views.map((label,i)=><button key={label} aria-pressed={tab===i} onClick={()=>select(i)}>
          {label}{i<2&&<b>{i===0?report.issues.length:report.behaviors.length}</b>}
        </button>)}
        <span className="rv-indicator" style={{transform:'translateX('+tab*100+'%)'}}/>
      </div>
      <section className="rv-page" key={tab}>
        {tab===0&&<Findings {...props} run={run} expanded={expanded} toggle={toggle}/>}
        {tab===1&&<Behaviors report={report} open={open}/>}
        {tab===2&&<Document run={run} report={report}/>}
      </section>
      {stages}
    </>}
  </div>
}
