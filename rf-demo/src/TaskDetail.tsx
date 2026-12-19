import { useLayoutEffect, useRef, useState } from 'react'
import { ArrowUpRight, Check, ChevronDown, Copy, FileText, LockKeyhole, MessageCircle, NotebookPen, RefreshCw, X } from 'lucide-react'
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Composer } from './Composer'
import { icons } from './catalog'
import { ALL_STATUSES, type PaDataset, type SkillItem, type TaskStatus } from './data'
import type { WorkActions } from './Items'
import { stateLabel, workflows, type Run, type Tool } from './runs'
import { day, delivery, diagnosis, latest, priorities, stage, type Mode, type Tracked, type Tracking } from './tracking'
import { MarkButton, Priority, Roadmap, Status } from './WorkControls'

interface Props extends WorkActions {
  task:Tracked
  tasks:Tracked[]
  initial?:Mode
  skills:SkillItem[]
  dataset?:PaDataset
  runs:Run[]
  links:{href:string;title:string}[]
  openRun:(id:string)=>void
  start:(skill?:SkillItem)=>void
  remote:boolean
  close:()=>void
  copy:(text:string,message?:string)=>void
  launch:(kind:Tool)=>void
  relate:(other:string,link:boolean)=>void
  save:(mode:Exclude<Mode,'ask'>,message:string,status?:TaskStatus)=>void
}

function Relations({task,tasks,relate,open,runs,links,openRun,launch,dataset}:Props) {
  const related=task.personal.related??[]
  const snippet=task.reviewSnippet
  return <>
    <h3>关联事项</h3>
    {tasks.filter(t=>related.includes(t.id)).map(t=><div className="work-linked" key={t.id}>
      <button className="work-link" onClick={()=>open(t.id)}><code>{t.id}</code>{t.title}<ArrowUpRight size={15}/></button>
      <button className="work-icon" aria-label={'取消关联 '+t.id} onClick={()=>relate(t.id,false)}><X size={14}/></button>
    </div>)}
    <select className="work-field" aria-label="添加关联" value="" onChange={e=>relate(e.target.value,true)}>
      <option disabled value="">＋ 关联 PR 或 DTS</option>
      {tasks.filter(t=>t.id!==task.id&&!related.includes(t.id)).map(t=><option key={t.id} value={t.id}>{t.id} · {t.title}</option>)}
    </select>
    <h3>运行与报告</h3>
    {links.map(link=><a key={link.href} className="work-link" href={link.href}><FileText size={15}/>{link.title}<ArrowUpRight size={15}/></a>)}
    {runs.map(r=><button className="work-link" key={r.id} onClick={()=>openRun(r.id)}><code>{r.id}</code>{r.title} · {stateLabel(r)}<ArrowUpRight size={15}/></button>)}
    {!links.length&&!runs.length&&<p>还没有关联运行。发起工作流时会带上 {task.id}。</p>}
    {snippet && <><h3>代码检视 · {snippet.severity}</h3>
      <p>{snippet.summary}</p><code>{snippet.file} · {snippet.line}</code><pre>{snippet.code}</pre></>}
    {dataset && <><h3>关联波形</h3><button className="work-link" onClick={()=>launch('pa')}>{dataset.name}<ArrowUpRight size={16}/></button>
      <ResponsiveContainer width="100%" height={145}>
        <LineChart data={dataset[dataset.importedChart??'spectrum']} margin={{top:10,right:10,left:-20,bottom:0}}>
          <CartesianGrid vertical={false} stroke="#eae9e3"/><XAxis dataKey="x" type="number" domain={['dataMin','dataMax']} tick={{fontSize:10}}/>
          <YAxis domain={['auto','auto']} tick={{fontSize:10}}/><Tooltip/>
          <Line dataKey="before" name="优化前" stroke="#949690" strokeDasharray="4 4" dot={false} isAnimationActive={false}/>
          <Line dataKey="after" name="优化后" stroke="#e14a18" dot={false} isAnimationActive={false}/>
        </LineChart>
      </ResponsiveContainer></>}
  </>
}

function Tools({task,launch,remote,skills,dataset,copy,start}:Props) {
  const [skillId,select]=useState('')
  const [ssh,setSsh]=useState(remote)
  const skill=skills.find(s=>s.id===skillId)
  const cmd=skill?.cliTemplate.replaceAll('{{TASK_ID}}',task.id).replaceAll('{{REPO_PATH}}',task.repoPath)
    .replaceAll('{{SSH_HOST}}',task.sshHost).replaceAll('{{PA_DATA}}',dataset?.dataPath??'/data/rf_bench/latest.csv')
  const tools:Tool[]=task.type==='REQ'?['sdd','review','dt','graphify','board']:['logs','pa','graphify','review','dt','board']
  return <>
    <h3>从 {task.id} 发起</h3>
    {tools.map(kind=>{
      const Icon=icons[kind]
      return <button key={kind} className="work-link" onClick={()=>launch(kind)}><Icon size={16}/>{workflows[kind]}<ArrowUpRight size={15}/></button>
    })}
    <button className="work-link" onClick={()=>start()}>全部工作流<ArrowUpRight size={15}/></button>
    <h3>运行 Skill</h3>
    <select aria-label="选择 Skill" className="work-field" value={skillId} onChange={e=>select(e.target.value)}>
      <option value="">选择已启用的 Skill</option>{skills.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}
    </select>
    {skill && cmd && <><pre>{cmd}</pre><div className="work-line"><button onClick={()=>copy(cmd)}>复制命令</button>
      <button className="work-primary" onClick={()=>start(skill)}>模拟运行</button></div></>}
    <h3>代码仓</h3><code>{task.repoPath || '未配置本地仓路径'}</code>
    {task.repoPath && <div className="work-line"><label><input type="checkbox" checked={ssh} onChange={e=>setSsh(e.target.checked)}/> Remote SSH</label>
      <a href={ssh?'vscode://vscode-remote/ssh-remote+'+task.sshHost+task.repoPath:'vscode://file/D:'+task.repoPath}>用 VS Code 打开 ↗</a></div>}
    {task.remoteUrl && /^https?:\/\//i.test(task.remoteUrl) && <>
      <h3>远端问题单</h3>
      <a className="work-link" href={task.remoteUrl} target="_blank" rel="noreferrer noopener">在 DTS 系统中打开<ArrowUpRight size={15}/></a>
    </>}
  </>
}

const modes:Record<Mode,string>={progress:'个人进展',note:'私人备注',sync:'同步 DTS',ask:'询问 Agent'}
const hints:Record<Mode,string>={progress:'记录今天的开发进展…',note:'仅自己可见的记录…',sync:'填写要同步的进展…',ask:'询问进展或下一步…'}
const snippets:Record<Mode,string[]>={
  progress:['今天完成了','仍需确认','下一步计划'], note:['复现条件','实测结论','排查记录'],
  sync:['已复现，当前现象为','根因分析','修复方案','回归验证结果'], ask:['总结当前进展','下一步建议做什么？','有哪些验收指标？'],
}

function localReply(t:Tracked,question:string) {
  if(/验收|指标/.test(question))return t.targetMetrics.map(m=>m.label+' '+m.target).join('\n')||'目前还没有登记验收指标。'
  if(/下一步|建议/.test(question))return t.personal.next || (t.type==='REQ'?'建议根据原始需求启动 SDD，核对验收条件。':'建议先记录复现条件并关联日志，再确认根因。')
  return [t.id+' · '+stage(t),latest(t),t.personal.wait && '等待 '+t.personal.wait,t.personal.next && '下一步 '+t.personal.next].filter(Boolean).join('\n')
}

export function TaskDetail(props:Props) {
  const {task:t,change,copy,save,close,initial,launch}=props
  const p=t.personal
  const plan=t.type==='REQ'
  const tabs=['概览','进展',plan?'交付检查':'定位与验证','关联','Agent']
  const [tab,show]=useState(initial?1:0)
  const [mode,setMode]=useState<Mode>(initial??(plan?'progress':'note'))
  const [preview,confirm]=useState(false)
  const [status,setStatus]=useState(t.status)
  const [dialogue,add]=useState<{question:string;answer:string}[]>([])
  const input=useRef<HTMLTextAreaElement>(null)
  const content=useRef<HTMLDivElement>(null)
  const dismiss=useRef<HTMLButtonElement>(null)
  const draft=p.drafts?.[mode]??''
  const update=(fields:Tracking)=>change(t.id,fields)
  const edit=(value:string)=>update({drafts:{...p.drafts,[mode]:value}})
  const allowed:Mode[]=plan?['progress','note','ask']:['note','sync','ask']
  useLayoutEffect(()=>{
    if(initial) input.current?.focus()
    else dismiss.current?.focus({preventScroll:true})
  },[initial])
  useLayoutEffect(()=>{
    if(content.current)content.current.scrollTop=0
  },[tab,dialogue.length,t.timeline.length,p.notes?.length])

  function submit(text:string) {
    if(mode==='sync'){confirm(true);return}
    if(mode==='ask'){
      add([{question:text.trim(),answer:localReply(t,text)},...dialogue])
      edit('');show(4)
    }else{
      save(mode,text)
      show(1)
    }
  }
  function accept(){
    save('sync',draft,status)
    confirm(false);setMode('note');show(1)
  }
  return <div className="work-shade" onClick={e=>{if(e.target===e.currentTarget)close()}} onKeyDown={e=>{
    if(e.key==='Escape' && preview && !e.nativeEvent.isComposing){e.stopPropagation();confirm(false)}
  }}>
    <aside className="work work-panel" role="dialog" aria-modal="true" aria-label={t.id+' 详情'}>
      <div className="work-panel-head">
        <div className="work-line">
          <button title="复制编号" onClick={()=>copy(t.id)}><code>{t.id}</code><Copy size={13}/></button>
          <span className="work-local">{plan?'PR 只读':'DTS 模拟'}</span>
          <MarkButton kind="pin" task={t} change={change}/><MarkButton kind="watch" task={t} change={change}/>
          <button className="work-icon" aria-label="关闭详情" ref={dismiss} onClick={close}><X size={19}/></button>
        </div>
        <h2>{t.title}</h2>
        <div className="work-identity">
          {plan?<Status task={t}/>:<button title="更新问题状态" aria-label="更新问题状态"
            onClick={()=>{setMode('sync');show(1);input.current?.focus()}}><Status task={t}/><ChevronDown size={13}/></button>}
          <span><Priority task={t} change={change}/>{priorities[p.priority??0]}</span>
          <span>{t.assignee}</span><span>{p.version||p.severity}</span>
        </div>
        <div className="work-tabs" role="group" aria-label="详情导航">
          {tabs.map((label,i)=><button key={label} aria-pressed={tab===i} onClick={()=>show(i)}>{label}</button>)}
        </div>
      </div>
      <div className="work-content" ref={content}>
        {tab===0 && <>
          {plan && <Roadmap task={t} change={change}/>}
          <h3>{plan?'原始需求':'问题现象'}<small>{t.domain}{plan?' · 原始状态 '+t.status:''}</small></h3><p>{t.spec}</p>
          <h3>最新进展</h3><p>{latest(t)}</p>
          <div className="work-planning">
            <label>下一步<input placeholder="接下来要做什么？" value={p.next??''} onChange={e=>update({next:e.target.value})}/></label>
            <label>等待他人<input placeholder="等待对象与原因" value={p.wait??''} onChange={e=>update({wait:e.target.value})}/></label>
            <label>截止日期<input type="date" value={p.due??''} onChange={e=>update({due:e.target.value})}/></label>
            <label>跟进提醒<input type="date" value={p.remind??''} onChange={e=>update({remind:e.target.value})}/></label>
            <div className="work-reminders"><button onClick={()=>update({remind:day(1)})}>明天</button>
              <button onClick={()=>update({remind:day(7)})}>一周后</button>{p.remind&&<button onClick={()=>update({remind:''})}>清除</button>}</div>
          </div>
          <button className="work-link" onClick={()=>launch(plan?'sdd':'logs')}>{plan?'从原始需求启动 SDD':'从此 DTS 分析日志'}<ArrowUpRight size={16}/></button>
          <button className="work-link" onClick={()=>show(3)}>查看关联事项与运行报告<ArrowUpRight size={16}/></button>
        </>}
        {tab===1 && <>
          {!!p.notes?.length && <><h3><LockKeyhole size={14}/>私人备注</h3>{p.notes.map((n,i)=><div key={i} className="work-event"><small>{n.time} · 仅本机</small><p>{n.text}</p></div>)}</>}
          <h3>进展记录</h3>
          {t.timeline.map((e,i)=><div key={i} className="work-event"><small>{e.author} · {e.tag} · {e.time}</small><p>{e.content}</p></div>)}
        </>}
        {tab===2 && <>
          {t.targetMetrics.length>0 && <><h3>验收指标</h3>{t.targetMetrics.map(m=><div className="work-metric" key={m.label}>{m.label}<code>{m.target}</code></div>)}</>}
          {plan?<><h3>交付检查<small>{p.checks?.length??0} / {delivery.length} · 个人记录</small></h3>
            {delivery.map(item=><label key={item} className="work-check"><input type="checkbox" checked={p.checks?.includes(item)??false}
              onChange={e=>update({checks:e.target.checked?[...p.checks??[],item]:p.checks?.filter(x=>x!==item)})}/>{item}</label>)}</>
            :diagnosis.map(label=><label className="work-finding" key={label}>{label}
              <textarea rows={2} className="work-field" value={p.findings?.[label]??''} placeholder="仅本机保存"
                onChange={e=>update({findings:{...p.findings,[label]:e.target.value}})}/></label>)}
        </>}
        {tab===3 && <Relations {...props}/>}
        {tab===4 && <>
          {dialogue.map((turn,i)=><div key={i} className="work-event"><p className="rf-thread-question">{turn.question}</p>
            <small>Frontier · 本地示例</small><p>{turn.answer}</p></div>)}
          <Tools {...props}/>
        </>}
      </div>
      <footer className="work-dock">
        {preview?<div className="work-confirm">
          <h3>确认模拟更新 · {t.id}</h3>
          <small>{t.status===status?status:t.status+' → '+status} · 只更新本地示例，不会写入生产系统</small>
          <p>{draft.trim()||'只变更状态'}</p>
          <div className="work-line"><button autoFocus onClick={()=>confirm(false)}>返回编辑</button>
            <button className="work-primary" onClick={accept}><Check size={15}/>确认模拟更新</button></div>
        </div>:<>
          {mode==='sync' && <div className="work-sync">
            <label>问题状态<select value={status} onChange={e=>setStatus(e.target.value as TaskStatus)} aria-label="问题状态">
              {ALL_STATUSES.map(s=><option key={s}>{s}</option>)}
            </select><ChevronDown size={13}/></label>
            {status!==t.status&&!draft.trim()?<button onClick={()=>confirm(true)}>预览状态修改</button>:<small>仅模拟，发送前预览</small>}
          </div>}
          {mode==='ask'&&<small>本地示例 · 按当前事项整理进展、下一步或验收指标</small>}
          <Composer mode="scoped" value={draft} onChange={edit} onSubmit={submit} placeholder={hints[mode]}
            scope={{inputRef:input,label:modes[mode],submitLabel:mode==='sync'?'预览同步':mode==='ask'?'发送':'记录',snippets:[t.id,...snippets[mode]]}}/>
          <div className="rf-thread-modes">{allowed.map(m=>{
            const Icon=m==='sync'?RefreshCw:m==='ask'?MessageCircle:m==='note'?LockKeyhole:NotebookPen
            return <button key={m} aria-pressed={mode===m} onClick={()=>{setMode(m);input.current?.focus()}}><Icon size={13}/>{modes[m]}</button>
          })}</div>
        </>}
      </footer>
    </aside>
  </div>
}
