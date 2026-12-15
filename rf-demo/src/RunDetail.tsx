import { useClock } from './useClock'
import { useState } from 'react'
import { ArrowUpRight, Check, CircleCheck, CircleDashed, Download, FileText, LoaderCircle, RefreshCw, X } from 'lucide-react'
import type { WorkbenchTask } from './data'
import { environments, planFor, progress, verdict, type Action, type Run } from './runs'
import { report, saveFile } from './reports'
import { RunBadge } from './Dashboard'
import { FlowIcon } from './Launch'

interface Props {
  run: Run
  task?: WorkbenchTask
  close: () => void
  action: (a: Action) => void
  issue: (summary: string) => void
  taskLink: (id:string) => void
  dataLink: (id:string) => void
  logs: () => void
  edit: () => void
  retry: () => void
}

export function RunDetail({run:r, task, close, action, issue, taskLink, dataLink, logs, edit, retry}:Props) {
  const [tab,setTab] = useState(0)
  const [artifact,select] = useState<number>()
  const steps = planFor(r)
  const index = artifact ?? r.step - 1
  const available = index >= 0 && index < r.step
  const now = useClock(r.phase==='running')
  const pct = progress(r,now)
  const pending = r.phase === 'waiting'
  const live = r.phase === 'running'
  const done = r.phase === 'done'
  const block = verdict(r)
  const last = steps[r.step-1]
  const body = available ? report(r,index,task) : ''
  const summary = block || (r.phase === 'failed' ? '模拟连接超时' : '待复测 · ' + r.title)
  return <div className="wb-overlay drawer-bg" onClick={close}>
    <aside role="dialog" aria-label="运行详情" className="run-detail" onClick={e=>e.stopPropagation()}>
      <div className="wb-row drawer-top"><span className="wb-inline">{r.id}<RunBadge run={r}/></span>
        <span className="wb-inline">模拟运行<button className="wb-icon" aria-label="关闭运行详情" onClick={close}><X size={19}/></button></span>
      </div>
      <div className="detail-body">
        <div className="wb-inline run-heading"><FlowIcon kind={r.kind}/><h2>{r.title}</h2></div>
        <div className="wb-inline run-meta">
          {task && <button className="wb-link" onClick={()=>taskLink(task.id)}>{task.id}<ArrowUpRight size={14}/></button>}
          <span>{environments[r.env]}</span>
          {r.kind === 'board' && <button className="wb-link" onClick={logs}>日志分析<ArrowUpRight size={14}/></button>}
          {r.dataset && <button className="wb-link" onClick={()=>dataLink(r.dataset!)}>查看 PA 曲线<ArrowUpRight size={14}/></button>}
          {r.retryOf && <span>重跑自 {r.retryOf}</span>}
        </div>
        <p className="run-input">{r.input}</p>
        <div className="wb-row"><span>已完成 {r.step} / {steps.length} 步</span><b>{pct}%</b></div>
        <progress max={100} value={pct}/>
        {pending && <div className="decision" role="status"><h3>{last.approval}</h3>
          <p>{report(r,r.step-1,task).split('\n\n').slice(3).join('\n')}</p>
          <div className="wb-inline"><button className="wb-btn primary" onClick={()=>action('approve')}><Check size={14}/>批准并继续</button>
            <button className="wb-btn" onClick={()=>action('reject')}>退回</button></div>
        </div>}
        {(block || r.phase === 'failed') && <div className="decision blocked" role="status">
          <h3>{summary}</h3><p>{block ? '执行已结束，工程验收未通过。请核对报告。' : '第二步执行失败。重试将使用原参数并解除模拟超时。'}</p>
        </div>}
        {done && !block && <div className="decision">
          <h3>{r.kind === 'fir' ? '系数已生成' : '模拟结果'}</h3>
          {r.fir ? <p>{r.fir.taps} 个抽头 · 点击下方产物查看和下载浮点、定点系数。</p> :
            <p>{report(r,r.step-1,task).split('\n\n').at(-1)}</p>}
        </div>}
        <div className="detail-tabs">
          {['子任务','运行日志','产物 ' + r.step].map((t,i)=><button key={i} aria-pressed={tab===i} onClick={()=>setTab(i)}>{t}</button>)}
        </div>
        {tab === 0 && steps.map((s,i)=>{
          const finished = i<r.step, active = i===r.step && live
          const Icon = finished ? CircleCheck : active ? LoaderCircle : CircleDashed
          return <button className={'wb-step '+(finished?'finished':active?'active':'')} key={s.name} disabled={!finished} onClick={()=>{select(i);setTab(2)}}>
            <Icon size={17}/><div>{s.name}<small>{s.agent} · {s.output}</small></div>
            <span>{finished ? '查看产物 ↗' : active ? '执行中' : i===r.step && r.phase==='failed' ? '超时' : pending || live ? '等待中' : '未执行'}</span>
          </button>
        })}
        {tab === 1 && <div className="run-log">{r.events.map((e,i)=><div key={i}><time>{new Date(e.at).toLocaleTimeString('zh-CN',{hour12:false})}</time>{e.message}</div>)}
          {live && <div>{steps[r.step].agent} · {steps[r.step].name}…</div>}
        </div>}
        {tab === 2 && <div className="files">
          {!available && <p className="wb-empty">还没有生成产物</p>}
          {steps.slice(0,r.step).map((s,i)=><button key={s.name} aria-pressed={index===i} onClick={()=>select(i)}><FileText size={14}/>{s.output}</button>)}
          {available && <><pre>{body}</pre><button className="wb-btn" onClick={()=>saveFile(r.id+'-'+steps[index].output,body)}><Download size={14}/>下载当前产物</button></>}
        </div>}
      </div>
      <footer>
        {live || pending ? <button className="wb-btn" onClick={()=>action('cancel')}>取消运行</button> : <>
          {(block || done && r.kind==='pa' || r.phase==='failed') &&
            <button className="wb-btn" onClick={()=>issue(summary)}>{r.issueId ? '查看 '+r.issueId : '生成问题单'}</button>}
          {r.kind !== 'skill' && r.kind !== 'pa' && <button className="wb-btn" onClick={edit}>{r.analysis ? '打开分析页' : '调整参数'}</button>}
          {done && r.fir && <button className="wb-btn primary" onClick={()=>saveFile(r.id+'-fir.json',report(r,2,task))}><Download size={15}/>定点系数</button>}
          <button className="wb-btn" onClick={retry}><RefreshCw size={14}/>{r.phase==='failed'?'重试':'重新运行'}</button>
        </>}
        <button className="wb-btn" onClick={close}>{live?'后台运行':'关闭'}</button>
      </footer>
    </aside>
  </div>
}
