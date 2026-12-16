import { useState } from 'react'
import { ArrowUpRight, ChevronDown, PenLine } from 'lucide-react'
import {
  CP_STATUS_LABELS, DFX_LABELS, DT_KIND_LABELS, EVIDENCE_LABELS,
  STATE_KIND_LABELS, renderMarkdown,
  type CodeData, type DesignData, type DtData, type SddRun, type SddStep, type SpecData,
} from './model'

function splitDiffByFile(diff: string): Record<string, string[]> {
  const map: Record<string, string[]> = {}
  let current = ''
  for (const line of diff.split('\n')) {
    if (line.startsWith('diff --git ')) {
      current = line.split(' b/')[1]?.trim() ?? ''
      map[current] = []
      continue
    }
    if (!current || line.startsWith('--- ') || line.startsWith('+++ ') || line.startsWith('new file')) continue
    map[current].push(line)
  }
  return map
}

function FilePath({ file, symbol }: { file: string; symbol?: string }) {
  const split = Math.max(file.lastIndexOf('/'), file.lastIndexOf('\\')) + 1
  return <code className="sdd-path">
    <span>{file.slice(0, split)}</span>{file.slice(split)}{symbol ? <span> :: {symbol}</span> : null}
  </code>
}

function CodeTokens({ text }: { text: string }) {
  const tokens = text.split(/(\b(?:if|return|else|true|false|const|static|int|void|struct|switch|case|while|NULL|uint32_t)\b|#(?:ifdef|endif|define)\b|\b[A-Z_]{3,}\b|\b\w+(?=\())/g)
  return <>{tokens.map((part, idx) => idx % 2 === 0 ? part : (
    <span key={idx} className={/^[A-Z_]+$/.test(part) ? 'sdd-const' : tokens[idx + 1]?.startsWith('(') ? 'sdd-fn' : 'sdd-kw'}>
      {part}
    </span>
  ))}</>
}

function FileDiff({ lines }: { lines: string[] }) {
  if (!lines.length) return <p className="sdd-prose" style={{ fontSize: 13, color: 'var(--muted)' }}>未捕获该文件的文本差异。</p>
  return <div className="sdd-diff">
    <pre><code>{lines.map((line, i) => {
      if (line.startsWith('@@')) {
        return <span key={i} className="sdd-code-line" data-t="@"><span className="sdd-sign">·</span><span>{line}</span></span>
      }
      const sign = line.startsWith('+') ? '+' : line.startsWith('-') ? '-' : ' '
      const content = sign === ' ' && !line.startsWith(' ') ? line : line.slice(1)
      return <span key={i} className="sdd-code-line" data-t={sign === ' ' ? undefined : sign}>
        <span className="sdd-sign">{sign}</span>
        <span><CodeTokens text={content}/></span>
      </span>
    })}</code></pre>
  </div>
}

interface ViewCallbacks {
  spotlight: string
  onRevise: (scope: string, prefill?: string) => void
  onTrace: (targetStep: SddStep, itemId: string) => void
}

function SpecView({ data, rawReq, spotlight, onRevise }: { data: SpecData; rawReq: string } & ViewCallbacks) {
  const hasOq = data.open_questions.length > 0
  const deltaNum = hasOq ? '03' : '02'
  const acNum = hasOq ? '04' : '03'
  const scopeNum = hasOq ? '05' : '04'

  return <>
    <section id="sec-raw" className="sdd-sec">
      <div className="sdd-sec-head">
        <span className="sdd-sec-mark"><b>01</b>原始需求 · 只读真值</span>
      </div>
      <div className="sdd-quote">{rawReq}</div>
    </section>

    {hasOq && <section id="sec-oq" className="sdd-sec">
      <div className="sdd-sec-head">
        <span className="sdd-sec-mark"><b>02</b>待澄清问题{data.open_questions.some(q => q.blocking && !q.resolution) && <i/>}</span>
      </div>
      <div className="sdd-items">
        {data.open_questions.map(q => <div key={q.id} id={'item-' + q.id} className={'sdd-item-row' + (spotlight === q.id ? ' spotlight' : '')}>
          <code>{q.id}</code>
          <div>
            <strong>{q.question}</strong>
            <p>{q.resolution ? `已确认：${q.resolution}` : `默认假设：${q.default_assumption}`}</p>
          </div>
          <span className="sdd-item-right">
            {q.resolution ? <span className="ok">已闭环</span> : <>
              <span className={q.blocking ? 'bad' : undefined}>{q.blocking ? '阻断' : '提示'}</span>
              <button type="button" className="sdd-ref-link" onClick={() => onRevise(q.id, `回复 ${q.id}：采用「${q.default_assumption}」`)}>
                答复<ArrowUpRight size={11}/>
              </button>
            </>}
          </span>
        </div>)}
      </div>
    </section>}

    <section id="sec-delta" className="sdd-sec">
      <div className="sdd-sec-head">
        <span className="sdd-sec-mark"><b>{deltaNum}</b>行为差分 · CURRENT → EXPECTED</span>
        <button type="button" className="sdd-revise-btn" onClick={() => onRevise('行为差分', '修订行为差分：')}><PenLine size={12}/>修订</button>
      </div>
      <div className="sdd-compare">
        <div className="sdd-compare-row"><small>当前行为</small><p>{data.problem.current}</p></div>
        <div className="sdd-compare-row"><small>期望行为</small><p>{data.problem.expected}</p></div>
      </div>
      {data.problem.delta && <div className="sdd-delta-callout">
        <small>BEHAVIOR DELTA</small>
        {data.problem.delta}
      </div>}
    </section>

    <section id="sec-ac" className="sdd-sec">
      <div className="sdd-sec-head">
        <span className="sdd-sec-mark"><b>{acNum}</b>验收标准 · ACCEPTANCE CRITERIA</span>
        <button type="button" className="sdd-revise-btn" onClick={() => onRevise('验收标准', '补充或调整验收标准：')}><PenLine size={12}/>修订</button>
      </div>
      <div className="sdd-items">
        {data.acceptance_criteria.map(ac => <div key={ac.id} id={'item-' + ac.id} className={'sdd-item-row' + (spotlight === ac.id ? ' spotlight' : '')}>
          <code>{ac.id}</code>
          <div>
            <strong>{ac.scenario}</strong>
            <p>{ac.criterion}</p>
          </div>
          <span className="sdd-item-right">
            <span>{ac.scope || '通用'}</span>
            <button type="button" className="sdd-revise-btn" onClick={() => onRevise(`${ac.id} · ${ac.scenario}`, `针对 ${ac.id}：`)}>
              <PenLine size={12}/>
            </button>
          </span>
        </div>)}
      </div>
    </section>

    <section id="sec-scope" className="sdd-sec">
      <div className="sdd-sec-head">
        <span className="sdd-sec-mark"><b>{scopeNum}</b>非目标与候选修改点</span>
      </div>
      {data.non_goals.length > 0 && <dl className="sdd-kv" style={{ marginBottom: 20 }}>
        <dt>Non-Goals</dt>
        <dd>{data.non_goals.map((x, i) => <div key={i}>— {x}</div>)}</dd>
      </dl>}
      <p className="sdd-prose" style={{ fontSize: 13.5, color: 'var(--soft)', marginBottom: 14 }}>
        主特性 <strong>{data.impact.primary_feature}</strong>
        {data.impact.modules.length > 0 ? ` · 模块 ${data.impact.modules.join(' / ')}` : ''}
        {data.impact.feature_docs.length > 0 ? ` · 知识库 ${data.impact.feature_docs.join('、')}` : ''}
      </p>
      <div className="sdd-items">
        {data.candidate_cps.map(c => <div key={c.id} className="sdd-item-row">
          <code>{c.id}</code>
          <div><FilePath file={c.file} symbol={c.symbol}/><p>{c.module} · {c.reason}</p></div>
          <span className="sdd-item-right"><span className={c.evidence === 'verified_code' ? 'ok' : undefined}>{EVIDENCE_LABELS[c.evidence]}</span></span>
        </div>)}
      </div>
    </section>
  </>
}

function DesignView({ data, spotlight, onRevise, onTrace }: { data: DesignData } & ViewCallbacks) {
  const initialCp = data.final_cps.some(c => c.id === spotlight) ? spotlight : (data.final_cps[0]?.id ?? '')
  const [openCp, setOpenCp] = useState(initialCp)
  const hasLifecycle = data.state_contracts.length > 0
  const cpNum = hasLifecycle ? '04' : '03'
  const guardNum = hasLifecycle ? '05' : '04'
  const touched = new Set(data.dfx.map(d => d.aspect))
  const unaffected = (Object.keys(DFX_LABELS) as (keyof typeof DFX_LABELS)[]).filter(k => !touched.has(k)).map(k => DFX_LABELS[k])

  return <>
    <section id="sec-solution" className="sdd-sec">
      <div className="sdd-sec-head">
        <span className="sdd-sec-mark"><b>01</b>方案决策与复用</span>
        <button type="button" className="sdd-revise-btn" onClick={() => onRevise('方案决策', '调整技术方案：')}><PenLine size={12}/>修订</button>
      </div>
      <p className="sdd-prose"><strong>{data.solution.selected}</strong></p>
      <p className="sdd-prose" style={{ color: 'var(--soft)' }}>{data.solution.rationale}</p>
      {data.reuse.length > 0 && <dl className="sdd-kv" style={{ marginTop: 18 }}>
        {data.reuse.map((r, i) => <div key={i} style={{ display: 'contents' }}>
          <dt>{i === 0 ? '复用机制' : ''}</dt>
          <dd><strong>{r.mechanism}</strong>{r.location ? <> · <FilePath file={r.location}/></> : null} — {r.usage}</dd>
        </div>)}
      </dl>}
      {data.solution.alternatives.length > 0 && <details className="sdd-fold">
        <summary>未采纳方案（{data.solution.alternatives.length}）<ChevronDown size={13}/></summary>
        <div className="sdd-fold-body">
          {data.solution.alternatives.map((a, i) => <div key={i}><strong>{a.name}</strong>：{a.rejected_reason}</div>)}
        </div>
      </details>}
    </section>

    <section id="sec-flow" className="sdd-sec">
      <div className="sdd-sec-head">
        <span className="sdd-sec-mark"><b>02</b>流程变化 · CURRENT → TARGET</span>
        <button type="button" className="sdd-revise-btn" onClick={() => onRevise('流程变化', '调整调用流转：')}><PenLine size={12}/>修订</button>
      </div>
      <div className="sdd-flows">
        <div><span className="sdd-flow-label">修改前</span><pre className="sdd-flow-pre">{data.flow.current}</pre></div>
        <div><span className="sdd-flow-label">修改后</span><pre className="sdd-flow-pre">{data.flow.target}</pre></div>
      </div>
    </section>

    {hasLifecycle && <section id="sec-lifecycle" className="sdd-sec">
      <div className="sdd-sec-head">
        <span className="sdd-sec-mark"><b>03</b>共享状态生命周期与防死锁契约<i/></span>
        <button type="button" className="sdd-revise-btn" onClick={() => onRevise('生命周期与防死锁契约', '修订共享状态生命周期或并发锁约束：')}><PenLine size={12}/>修订</button>
      </div>
      {data.state_contracts.map((sc, i) => <div key={i} className="sdd-contract">
        <div className="sdd-contract-head">
          <code>{sc.resource}</code>
          <span>{STATE_KIND_LABELS[sc.kind]}</span>
          {sc.contexts.length > 0 && <span>· {sc.contexts.join(' / ')}</span>}
        </div>
        <div className="sdd-timeline">
          <div className="sdd-tl-node"><small><i/>01 Init</small><span>{sc.lifecycle.init || '—'}</span></div>
          <div className="sdd-tl-node"><small><i/>02 置位</small><span>{sc.lifecycle.acquire || '—'}</span></div>
          <div className="sdd-tl-node"><small><i/>03 正常释放</small><span>{sc.lifecycle.release || '—'}</span></div>
          <div className="sdd-tl-node fault"><small><i/>04 异常清理</small><span>{sc.lifecycle.fault_cleanup || '—'}</span></div>
        </div>
        <div className="sdd-delta-callout">
          <small>CONCURRENCY & DEADLOCK GUARD</small>
          {sc.concurrency_rule}
        </div>
      </div>)}
    </section>}

    <section id="sec-cp" className="sdd-sec">
      <div className="sdd-sec-head">
        <span className="sdd-sec-mark"><b>{cpNum}</b>FINAL CHANGE POINTS</span>
      </div>
      <div className="sdd-acc">
        {data.final_cps.map(cp => {
          const expanded = openCp === cp.id || spotlight === cp.id
          return <article key={cp.id} id={'item-' + cp.id} className={'sdd-acc-item' + (spotlight === cp.id ? ' spotlight' : '')}>
            <button type="button" className="sdd-acc-btn" aria-expanded={expanded} onClick={() => setOpenCp(expanded ? '' : cp.id)}>
              <code>{cp.id}</code>
              <span className="sdd-acc-title"><FilePath file={cp.file} symbol={cp.symbol}/></span>
              <span className="sdd-acc-meta">{cp.module}</span>
              <ChevronDown size={15}/>
            </button>
            {expanded && <div className="sdd-acc-body">
              <dl className="sdd-kv">
                <dt>改动细节</dt><dd>{cp.change}</dd>
                {cp.registers && <><dt>寄存器 / 配置</dt><dd>{cp.registers}</dd></>}
                {cp.exception && <><dt>异常与回退</dt><dd>{cp.exception}</dd></>}
                {cp.compatibility && <><dt>芯片 / 兼容</dt><dd>{cp.compatibility}</dd></>}
              </dl>
              <div className="sdd-acc-foot">
                <span className="sdd-trace-links">
                  覆盖验收：
                  {cp.ac_ids.map(ac => <button key={ac} type="button" className="sdd-ref-link" onClick={() => onTrace('spec', ac)}>{ac}</button>)}
                </span>
                <button type="button" className="sdd-ghost" onClick={() => onRevise(`${cp.id} · ${cp.file}`, `针对 ${cp.id}（${cp.file}）：`)}>
                  <PenLine size={12}/>修订此 CP
                </button>
              </div>
            </div>}
          </article>
        })}
      </div>
    </section>

    <section id="sec-guard" className="sdd-sec">
      <div className="sdd-sec-head">
        <span className="sdd-sec-mark"><b>{guardNum}</b>编码护栏与验证底线</span>
        <button type="button" className="sdd-revise-btn" onClick={() => onRevise('编码护栏与 DFX', '调整编码护栏或测试策略：')}><PenLine size={12}/>修订</button>
      </div>
      <dl className="sdd-kv">
        {data.scope_guard.allowed_paths.length > 0 && <>
          <dt>允许改动</dt>
          <dd>{data.scope_guard.allowed_paths.map((p, i) => <span key={p}>{i > 0 ? '　·　' : ''}<FilePath file={p}/></span>)}</dd>
        </>}
        {data.scope_guard.forbidden.length > 0 && <><dt>禁止事项</dt><dd>{data.scope_guard.forbidden.join('；')}</dd></>}
        {data.scope_guard.invariants.length > 0 && <><dt>不变量</dt><dd>{data.scope_guard.invariants.join('；')}</dd></>}
      </dl>

      <details className="sdd-fold">
        <summary>
          DFX 与测试策略（{data.dfx.length} 项实质 DFX · {data.test_plan.length} 条策略{data.risks.length ? ` · ${data.risks.length} 条风险` : ''}）
          <ChevronDown size={13}/>
        </summary>
        <div className="sdd-fold-body">
          {data.dfx.map((d, i) => <div key={i}><strong>{DFX_LABELS[d.aspect]}</strong>：{d.impact} → {d.mitigation}</div>)}
          {unaffected.length > 0 && <div style={{ color: 'var(--muted)' }}>其余维度（{unaffected.join(' / ')}）已自检无新增风险。</div>}
          {data.test_plan.map((t, i) => <div key={i}><code>{t.cp_id}</code> {t.scenarios.join(' · ')}（观测：{t.observation}）</div>)}
          {data.risks.map((r, i) => <div key={i} style={{ color: 'var(--accent)' }}>遗留风险：{r}</div>)}
        </div>
      </details>
    </section>
  </>
}

function CodeView({ data, diff, onRevise, onTrace }: { data: CodeData; diff: string } & ViewCallbacks) {
  const gf = data.git_facts
  const files = gf?.changed_files ?? []
  const out = gf?.out_of_scope_files ?? []
  const byFile = splitDiffByFile(diff)
  const [openFile, setOpenFile] = useState(files[0]?.path ?? '')

  return <>
    <section id="sec-code-summary" className="sdd-sec">
      <div className="sdd-sec-head">
        <span className="sdd-sec-mark"><b>01</b>变更总述与范围核验{out.length > 0 && <i/>}</span>
      </div>
      <p className="sdd-prose">{data.summary}</p>
      {out.length > 0 && <div className="sdd-delta-callout" role="alert">
        <small>OUT OF SCOPE</small>
        以下文件超出详设白名单，请核实或让 Codex 回退：{out.join('、')}
      </div>}
    </section>

    <section id="sec-files" className="sdd-sec">
      <div className="sdd-sec-head">
        <span className="sdd-sec-mark"><b>02</b>改动文件与真实 DIFF</span>
      </div>
      {files.length > 0 ? <div className="sdd-acc">
        {files.map(f => {
          const expanded = openFile === f.path
          return <article key={f.path} className="sdd-acc-item">
            <button type="button" className="sdd-acc-btn compact-id" aria-expanded={expanded} onClick={() => setOpenFile(expanded ? '' : f.path)}>
              <code>{f.status}</code>
              <span className="sdd-acc-title"><FilePath file={f.path}/></span>
              <span className="sdd-acc-meta">
                <span>+{f.added} −{f.deleted}</span>
                <span className={f.in_scope ? 'ok' : 'bad'}>{f.in_scope ? '范围内' : '越界'}</span>
              </span>
              <ChevronDown size={15}/>
            </button>
            {expanded && <div className="sdd-acc-body compact-id">
              <FileDiff lines={byFile[f.path] ?? []}/>
              <div className="sdd-acc-foot">
                <span>分支 {gf?.branch} · 工作区未自动提交</span>
                <button type="button" className="sdd-ghost" onClick={() => onRevise(f.path, `针对 ${f.path} 的改动：`)}>
                  <PenLine size={12}/>修订此文件
                </button>
              </div>
            </div>}
          </article>
        })}
      </div> : <p className="sdd-prose" style={{ color: 'var(--muted)' }}>当前分支相对基线暂无文件差异。</p>}
    </section>

    <section id="sec-cp-check" className="sdd-sec">
      <div className="sdd-sec-head">
        <span className="sdd-sec-mark"><b>03</b>FINAL CP 落地核对与自检</span>
      </div>
      <div className="sdd-items">
        {data.cp_results.map(r => <div key={r.cp_id} className="sdd-item-row">
          <button type="button" className="sdd-ref-link" style={{ justifySelf: 'start' }} onClick={() => onTrace('design', r.cp_id)}>{r.cp_id}</button>
          <div><strong>{r.note}</strong><p>{r.files.join(' · ')}</p></div>
          <span className="sdd-item-right"><span className={r.status === 'implemented' ? 'ok' : 'bad'}>{CP_STATUS_LABELS[r.status]}</span></span>
        </div>)}
      </div>
      {(data.checks.length > 0 || data.notes.length > 0) && <details className="sdd-fold">
        <summary>构建检查与备注（{data.checks.length + data.notes.length}）<ChevronDown size={13}/></summary>
        <div className="sdd-fold-body">
          {data.checks.map((c, i) => <div key={'c' + i}><code>{c.command}</code> — {c.status}{c.note ? `（${c.note}）` : ''}</div>)}
          {data.notes.map((n, i) => <div key={'n' + i}>{n}</div>)}
        </div>
      </details>}
    </section>
  </>
}

function DtView({ data, spotlight, onRevise, onTrace }: { data: DtData } & ViewCallbacks) {
  const initialCase = data.cases.some(c => c.id === spotlight) ? spotlight : (data.cases[0]?.id ?? '')
  const [openCase, setOpenCase] = useState(initialCase)

  return <>
    <section id="sec-dt-summary" className="sdd-sec">
      <div className="sdd-sec-head">
        <span className="sdd-sec-mark"><b>01</b>覆盖综述与代码缺口{data.code_gaps.length > 0 && <i/>}</span>
      </div>
      <p className="sdd-prose">{data.summary}</p>
      {data.code_gaps.length > 0 && <div className="sdd-delta-callout" role="alert">
        <small>CODE GAPS</small>
        {data.code_gaps.join('；')}
      </div>}
    </section>

    <section id="sec-dt-cases" className="sdd-sec">
      <div className="sdd-sec-head">
        <span className="sdd-sec-mark"><b>02</b>行为用例明细 · 纯文档设计</span>
      </div>
      <div className="sdd-acc">
        {data.cases.map(item => {
          const expanded = openCase === item.id || spotlight === item.id
          return <article key={item.id} id={'item-' + item.id} className={'sdd-acc-item' + (spotlight === item.id ? ' spotlight' : '')}>
            <button type="button" className="sdd-acc-btn" aria-expanded={expanded} onClick={() => setOpenCase(expanded ? '' : item.id)}>
              <code>{item.id}</code>
              <span className="sdd-acc-title">{item.title}</span>
              <span className="sdd-acc-meta">{DT_KIND_LABELS[item.kind]}</span>
              <ChevronDown size={15}/>
            </button>
            {expanded && <div className="sdd-acc-body">
              <dl className="sdd-kv" style={{ marginBottom: 14 }}>
                <dt>前置条件</dt><dd>{item.precondition}</dd>
                <dt>触发序列</dt><dd>{item.trigger}</dd>
                <dt>断言观测</dt><dd>{item.observation}</dd>
              </dl>
              <div className="sdd-compare">
                <div className="sdd-compare-row"><small>修改前</small><p>{item.before_behavior}</p></div>
              </div>
              <div className="sdd-delta-callout">
                <small>EXPECTED BEHAVIOR</small>
                {item.expected_behavior}
              </div>
              <div className="sdd-acc-foot">
                <span className="sdd-trace-links">
                  追踪：
                  {item.ac_ids.map(ac => <button key={ac} type="button" className="sdd-ref-link" onClick={() => onTrace('spec', ac)}>{ac}</button>)}
                  {item.cp_ids.map(cp => <button key={cp} type="button" className="sdd-ref-link" onClick={() => onTrace('design', cp)}>{cp}</button>)}
                </span>
                <button type="button" className="sdd-ghost" onClick={() => onRevise(`${item.id} · ${item.title}`, `针对用例 ${item.id}：`)}>
                  <PenLine size={12}/>修订此用例
                </button>
              </div>
            </div>}
          </article>
        })}
      </div>
    </section>

    <section id="sec-dt-matrix" className="sdd-sec">
      <div className="sdd-sec-head">
        <span className="sdd-sec-mark"><b>03</b>验收覆盖矩阵</span>
      </div>
      <div className="sdd-items">
        {data.coverage.map(c => <div key={c.ac_id} className="sdd-item-row">
          <button type="button" className="sdd-ref-link" style={{ justifySelf: 'start' }} onClick={() => onTrace('spec', c.ac_id)}>{c.ac_id}</button>
          <div>
            <strong>{c.case_ids.join(' · ') || '暂无用例'}</strong>
            <p className="sdd-trace-links">
              对应 CP：{c.cp_ids.map(cp => <button key={cp} type="button" className="sdd-ref-link" onClick={() => onTrace('design', cp)}>{cp}</button>)}
            </p>
          </div>
          <span className="sdd-item-right"><span className={c.covered ? 'ok' : 'bad'}>{c.covered ? '已覆盖' : '未覆盖'}</span></span>
        </div>)}
      </div>
    </section>
  </>
}

interface Props extends ViewCallbacks {
  run: SddRun
  step: SddStep
  raw: boolean
}

export function StepContent({ run, step, raw, spotlight, onRevise, onTrace }: Props) {
  const entry = run.steps[step]
  if (!entry.data) return null
  if (raw) {
    return <div className="sdd-raw-wrap">
      <pre className="sdd-raw-pre">{run.markdowns?.[step] || renderMarkdown(run, step)}</pre>
    </div>
  }
  const cb = { spotlight, onRevise, onTrace }
  return <>
    {step === 'spec' && <SpecView data={entry.data as SpecData} rawReq={run.raw_requirement} {...cb}/>}
    {step === 'design' && <DesignView data={entry.data as DesignData} {...cb}/>}
    {step === 'code' && <CodeView data={entry.data as CodeData} diff={run.diff || ''} {...cb}/>}
    {step === 'dt' && <DtView data={entry.data as DtData} {...cb}/>}
  </>
}
