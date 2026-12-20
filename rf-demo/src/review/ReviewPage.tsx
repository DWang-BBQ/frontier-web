import { useEffect, useState, type FormEvent } from 'react'
import { ArrowLeft, ArrowUpRight, ChevronDown, ChevronRight, CircleAlert, CircleCheck, Download, GitPullRequest, Hash, Link2, LoaderCircle, RotateCcw, Square } from 'lucide-react'
import { useClock } from '../useClock'
import type { WorkbenchTask } from '../data'
import { agents, parseMR, sample, sampleReport, states, type Backend, type Review } from './model'
import { api, portable, type Reviews } from './api'
import { ReportView } from './ReportView'
import { LaunchComposer } from '../ComposerFrame'
import { RevisionTrace } from './RevisionTrace'
import { saveFile } from '../reports'
import { fetchReviewDt, type DtService, type ReviewDtResult } from '../dt/api'
import './review.css'

function downloadSample() {
  const {issues,behaviors,summary}=sampleReport
  const sections = [
    '# '+sample.title+' · 示例报告', sample.project+' !'+sample.iid+' · '+sample.base+' → '+sample.head,
    summary, '## 检视意见',
    ...issues.map(i=>'### '+i.reason+'\n\n'+i.file+' L'+i.line+'\n\n'+i.proof+'\n\n'+i.suggestion),
    '## 行为变化',
    ...behaviors.map(b=>'### '+b.title+'\n\n- 修改前　'+b.before+'\n- 修改后　'+b.after+'\n\n'+b.delta),
  ]
  saveFile('Review-331-示例.md',sections.join('\n\n'))
}

export function ReviewList({runs, center=false}:{runs:Review[]; center?:boolean}) {
  const [all, show] = useState(false)
  if (!runs.length) return null
  const size = center ? 3 : 5
  return <section className={'rv rv-list'+(center?' center':'')}>
    <header><h2>{center?'MR 检视':'最近检视'}</h2>
      {runs.length>size && <button onClick={()=>show(!all)}>{all?'收起':'查看全部 '+runs.length}<ChevronDown size={13}/></button>}
    </header>
    {runs.slice(0,all?undefined:size).map(run=><a key={run.id} href={'#review/'+run.id}>
      <GitPullRequest size={17}/><code>!{run.iid}</code>
      <span>{run.title}<small>{run.project} · {run.head.slice(0,8)} · {agents[run.backend]}</small></span>
      <span>{states[run.status]}{run.issueCount>0?' · '+run.issueCount+' 条意见':''}</span>
      <time>{new Date(run.started).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})}</time>
      <ChevronRight size={15}/>
    </a>)}
  </section>
}

function StartReview({service:s,tasks,initial}:{service:Reviews;tasks:WorkbenchTask[];initial:string}) {
  const [url,edit] = useState('')
  const [ticket, setTicket] = useState(initial)
  const [preference,choose] = useState<string>(()=>{try{return localStorage.getItem('frontier.rf.review.agent')||''}catch{return ''}})
  const [busy,wait] = useState(false)
  const [error,fail] = useState('')
  const mr = parseMR(url)
  const available = s.data?.agents ?? []
  const backend = available.find(b=>b===preference) || available[0]
  const profile = mr && s.data?.projects[mr.project]
  const issue = !url.trim() ? '' : !mr ? '请输入完整 MR 链接，例如 https://codehub.example.com/team/repo/merge_requests/331'
    : !s.online || !s.data?.host ? '' : mr.host!==s.data.host ? '链接与配置的 CodeHub 站点不一致。'
    : !profile ? '项目尚未配置，请检查 review.local.json。' : ''
  const blocked = portable?'单文件版仅供体验。真实检视请从本机服务打开工作台。':
    s.loading?'正在连接本机服务…':!s.online?'未连接本机检视服务。':!Object.keys(s.data?.projects??{}).length?'请先配置本机检视项目。':
    !s.data?.codehub?'本机服务找不到 codehub-cli。':!backend?'未检测到可用 Agent。':''
  async function submit(e:FormEvent) {
    e.preventDefault()
    if (!mr || issue || blocked || !backend || busy) return
    wait(true);fail('')
    try {
      await s.start(url.trim(),backend,ticket)
    } catch (err) {fail((err as Error).message)}
    finally {wait(false)}
  }
  return <div className="rv rf-launch-page">
    <header className="workflow-lead">
      <div><p>Code Review</p><h1>一起琢磨<strong>更好的写法<span>。</span></strong></h1></div>
      <RevisionTrace/>
    </header>
    <form onSubmit={submit} className="rf-launch">
      <LaunchComposer icon={<Link2 size={18}/>} action={busy?'读取版本':'开始检视'}
        disabled={!!blocked || !!issue || !mr} busy={busy} hint={blocked || issue || undefined}>
        <input aria-label="CodeHub MR 链接" autoComplete="off" spellCheck={false} value={url}
          onChange={e=>{edit(e.target.value);fail('')}} placeholder="粘贴 CodeHub MR 链接…"/>
      </LaunchComposer>
      <div className="rf-launch-tools">
        <label className="rf-option"><img src="/frontier.svg" alt=""/>{backend?agents[backend]:'选择 Agent'}<ChevronDown size={13}/>
          <select value={backend||''} aria-label="检视 Agent" onChange={e=>{
            choose(e.target.value)
            try {localStorage.setItem('frontier.rf.review.agent',e.target.value)} catch { /* session only */ }
          }}>
            {!backend&&<option disabled value="">未检测到本机 Agent</option>}
            {(Object.keys(agents) as Backend[]).map(b=><option value={b} key={b} disabled={!available.includes(b)}>{agents[b]}{available.includes(b)?'':' · 不可用'}</option>)}
            <option disabled>DeepSeekHarness · 暂未接入</option>
          </select>
        </label>
        <label className="rf-option"><Hash size={15}/>{ticket||'关联 PR / DTS'}<ChevronDown size={13}/>
          <select aria-label="关联 PR / DTS" value={ticket} onChange={e=>setTicket(e.target.value)}>
            <option value="">不关联</option>
            {tasks.map(t=><option key={t.id} value={t.id}>{t.id} · {t.title}</option>)}
          </select>
        </label>
      </div>
    </form>
    {mr&&!issue&&<p className="rv-hint"><GitPullRequest size={15}/>{mr.project} !{mr.iid}{profile?' · '+profile:''}</p>}
    {(error||issue)&&<p className="rv-error" role="alert">{error||issue}</p>}
    <div className="rv-hint">
      {blocked?<><span className="rv-dot"/>{blocked}{!portable&&!s.loading&&<button onClick={s.refresh}>重新连接</button>}</>:
      <><CircleCheck size={14}/>本机服务已连接 · 只读检视</>}
    </div>
    <ReviewList runs={s.data?.runs||[]}/>
    <section className="rv-example">
      <h2>示例报告</h2>
      <a href="#review/example">
        <GitPullRequest size={17}/><code>!{sample.iid}</code>
        <span><strong>{sample.title}</strong><small>{sample.project}　·　2 条检视意见　·　3 个行为场景</small></span>
        <span>查看示例<ArrowUpRight size={16}/></span>
      </a>
    </section>
    {blocked&&<details className="rv-help"><summary>如何连接本机检视服务？</summary>
      <p>在 rf-demo 中按 README 配置 review.local.json，安装服务依赖并构建前端。运行 <code>python -m bridge.service</code> 后，在浏览器打开 <code>http://127.0.0.1:8765/#review</code>。服务使用本机已登录的 CLI。</p>
    </details>}
  </div>
}

function StageLog({run}:{run:Review}) {
  const live=run.status==='running'
  const seconds=run.ended?Math.max(0,Math.round((run.ended-run.started)/1000)):0
  return <details className="rv-stages" open={live}>
    <summary>阶段记录{!live&&seconds>0?' · '+seconds+' 秒':''}</summary>
    <ol>{run.logs.map((s,i)=><li key={i}>{s}</li>)}</ol>
    {!run.logs.length&&<p>{live?'等待引擎上报进度':'未收到阶段记录'}</p>}
    {!live&&<code>{run.id}</code>}
  </details>
}

function Progress({run,service}:{run:Review;service:Reviews}) {
  const now = useClock(true)
  const elapsed = Math.max(0, Math.floor((now-run.started)/1000))
  const [error,fail] = useState('')
  const [stopping,stop] = useState(false)
  return <section className="rv-progress">
    <h2><LoaderCircle className="rv-spin" size={18}/>{run.stage}<code>{Math.floor(elapsed/60)}:{String(elapsed%60).padStart(2,'0')}</code></h2>
    <p>{service.online?'可离开此页，随后从运行中心查看进度。':'连接已断开，正在重新连接…'}</p>
    <StageLog run={run}/>
    {error&&<p role="alert">{error}</p>}
    <button className="rv-small" disabled={stopping||!service.online} onClick={async()=>{
      stop(true)
      try {await service.cancel(run.id)} catch(e){fail((e as Error).message);stop(false)}
    }}><Square size={12}/>停止检视</button>
  </section>
}

function ReviewDt({ run, dt }: { run: Review; dt: DtService }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const remote = dt.data?.projects[run.project]
  const [result, setResult] = useState<ReviewDtResult>()
  useEffect(() => {
    let active = true
    fetchReviewDt(run.id).then(data => {
      if (active) { setResult(data); setError('') }
    }).catch(err => {
      if (active) { setResult(undefined); setError(err.message) }
    })
    return () => { active = false }
  }, [run, dt.data])
  if (!result?.eligible) return error ? <p className="rv-error" role="alert">{error}</p> : null
  const linked = result.match
  if (!remote?.available && !linked) return null
  async function launch() {
    setBusy(true)
    setError('')
    try {
      await dt.launch({ review_id: run.id })
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return <div className="rv-dt">
    <span>DT · <code>{run.head.slice(0, 8)}</code></span>
    {linked ? <a href={'#dt/' + linked.id}>
      {linked.verified ? '已通过' : linked.stats.verdict === 'BLOCK' ? '已阻断' : '未核验'}
      {' · '}{linked.stats.passed}/{linked.stats.total} 通过<ChevronRight size={13}/>
    </a> : <span>暂无匹配本次检视的 DT 结果</span>}
    {remote?.available && <button type="button" disabled={busy || remote.busy} onClick={launch}
      title={`在 ${remote.host} 核对当前提交并重新构建，不会切换分支`}>
      {busy ? '正在启动…' : remote.busy ? '工作区执行中' : '执行同版本 DT'}
    </button>}
    {error && <span role="alert">{error}</span>}
  </div>
}

export function ReviewPage({service:s,dt,id,tasks,initial,copy}:{service:Reviews;dt:DtService;id:string;tasks:WorkbenchTask[];initial:string;copy:(v:string)=>void}) {
  const [busy,wait] = useState(false)
  const [error,fail] = useState('')
  if (!id) return <StartReview service={s} tasks={tasks} initial={initial}/>
  const demo = id===sample.id
  const run = demo?sample:s.data?.runs.find(r=>r.id===id)
  const retry = async()=>{
    if (!run || !s.data) return
    wait(true);fail('')
    try {await s.start('https://'+s.data.host+'/'+run.project+'/merge_requests/'+run.iid,run.backend,run.task||'')}
    catch(e){fail((e as Error).message)}
    finally {wait(false)}
  }
  return <div className="rv rv-detail">
    <div className="rv-toolbar">
      <a href="#review"><ArrowLeft size={15}/>全部检视</a>
      {demo?<><span>离线示例</span><button onClick={downloadSample}><Download size={15}/>下载报告</button></>:run&&<>
        {run.status!=='running'&&<button disabled={busy||!s.online} onClick={retry}><RotateCcw size={13}/>{busy?'核对中':run.status==='completed'?'检查新版本':'重试'}</button>}
        {run.files.length>0&&<details><summary><Download size={14}/>下载<ChevronDown size={12}/></summary>
          <div>{run.files.map(name=><a key={name} href={api+'/'+id+'/files/'+name} download>{name}</a>)}</div></details>}
      </>}
    </div>
    {error&&<p role="alert" className="rv-error">{error}</p>}
    {run && !demo && s.online && dt.online && run.status === 'completed' && <ReviewDt run={run} dt={dt}/>}
    {!run ? <p>{s.loading?'正在读取检视…':!s.online?'请连接本机检视服务。':'没有找到这次检视。'}</p> : <>
      {['completed','partial'].includes(run.status)?
        <ReportView run={run} copy={copy} stages={!demo&&<StageLog run={run}/>}/>:
        <>
          <header className="rv-hero">
            <div><div className="rv-kicker"><GitPullRequest size={15}/>{run.project} <b>!{run.iid}</b></div>
              <h1>{run.title}</h1>
              <p className="rv-meta">{states[run.status]} · {agents[run.backend]} {run.task}</p>
            </div>
            <RevisionTrace live={run.status==='running'}/>
          </header>
          {run.error&&<p className="rv-error"><CircleAlert size={15}/>{run.error}</p>}
          {run.status==='running'?<Progress run={run} service={s}/>:<StageLog run={run}/>}
        </>}
    </>}
  </div>
}
