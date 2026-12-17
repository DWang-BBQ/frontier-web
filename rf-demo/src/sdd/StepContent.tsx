import { useState } from 'react'
import { ArrowRight, ArrowUpRight, ChevronDown, MessageCircleQuestion, PenLine } from 'lucide-react'
import {
  CP_STATUS_LABELS, DFX_LABELS, DT_KIND_LABELS, EVIDENCE_LABELS,
  STATE_KIND_LABELS, renderMarkdown, requiredStep, shouldFoldRequirement, stepCurrent,
  type CodeData, type DesignData, type DtData, type SddRun, type SddStep, type SpecData,
} from './model'

function splitDiffByFile(diff: string): Record<string, string[]> {
  const map: Record<string, string[]> = Object.create(null)
  let current = ''
  for (const line of diff.split('\n')) {
    if (line.startsWith('diff --git ')) {
      current = line.match(/^diff --git a\/(.+) b\/\1$/)?.[1] ?? line.split(' b/').at(-1) ?? ''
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

function SpecView({ data, rawReq, files, changes, spotlight, onTrace, onRevise, onAcceptAssumptions }: {
  data: SpecData; rawReq: string; files: SddRun['requirement_files']; changes: DesignData['final_cps']; onAcceptAssumptions?: () => void
} & ViewCallbacks) {
  const pending = data.open_questions.filter(q => !q.resolution.trim())
    .sort((a, b) => Number(b.blocking) - Number(a.blocking))
  const answered = data.open_questions.filter(q => q.resolution.trim())
  const [all, showAll] = useState(false)
  const [rawOpen, setRawOpen] = useState(() => !shouldFoldRequirement(rawReq, files))
  return <>
    {!!pending.length && <section id="sec-oq" className="sdd-sec sdd-questions">
      {(all || onAcceptAssumptions ? pending : pending.slice(0, 1)).map(q =>
        <div key={q.id} id={'item-' + q.id} className="sdd-question">
          <div>
            <h2><MessageCircleQuestion size={17}/>{q.blocking ? '需要你确认' : '待澄清'}<code>{q.id}</code></h2>
            <p>{q.question}</p>
            {q.default_assumption && <small>默认假设　{q.default_assumption}</small>}
          </div>
          <button type="button" className={onAcceptAssumptions ? 'sdd-ghost' : 'sdd-cta'} onClick={() => onRevise(q.id,
            q.default_assumption ? `回复 ${q.id}：采用「${q.default_assumption}」` : `回复 ${q.id}：`)}>
            答复<ArrowUpRight size={15}/>
          </button>
        </div>
      )}
      {onAcceptAssumptions ? <div className="sdd-assumptions">
        <span>暂不答复，按默认假设生成详设吗？</span>
        <button type="button" className="sdd-cta" onClick={onAcceptAssumptions}>
          按默认假设继续<ArrowRight size={14}/>
        </button>
      </div> : pending.length > 1 && <button type="button" className="sdd-ghost" aria-expanded={all} onClick={() => showAll(!all)}>
        {all ? '收起其他问题' : `还有 ${pending.length - 1} 个问题`}<ChevronDown size={14}/>
      </button>}
    </section>}
    {(!pending.length || data.quality_gate === 'BLOCK') && data.quality_summary &&
      <p className="sdd-summary">{data.quality_summary}</p>}
    {!!answered.length && <details className="sdd-fold sdd-sec" id="sec-answers">
      <summary>已确认的决策（{answered.length}）<ChevronDown size={14}/></summary>
      <div className="sdd-fold-body">{answered.map(q =>
        <div key={q.id}><strong>{q.id}　{q.question}</strong><p>{q.resolution}</p></div>
      )}</div>
    </details>}
    <section id="sec-delta" className="sdd-sec">
      <div className="sdd-sec-head">
        <h2 className="sdd-sec-mark">行为变化</h2>
        <button type="button" className="sdd-revise-btn" onClick={() => onRevise('行为变化', '修订行为差分：')}><PenLine size={13}/>修订</button>
      </div>
      <div className="sdd-before-after">
        <div><h3>当前行为</h3><p>{data.problem.current}</p></div>
        <ArrowRight size={20}/>
        <div><h3>预期行为</h3><p>{data.problem.expected}</p></div>
      </div>
      <details id="sec-raw" className="sdd-fold sdd-origin" open={rawOpen} onToggle={e => setRawOpen(e.currentTarget.open)}>
        <summary>{rawOpen ? '原始需求' : '查看原始需求'}{!!files?.length && ' · ' + files.length + ' 个附件'}<ChevronDown size={14}/></summary>
        <div className="sdd-quote">{rawReq}</div>
        {data.problem.delta && <p>关键变化　{data.problem.delta}</p>}
        {!!pending.length && data.quality_summary && <p>规格评估　{data.quality_summary}</p>}
      </details>
    </section>

    {!!data.domain_requirements?.length && <section id="sec-domains" className="sdd-sec">
      <div className="sdd-sec-head">
        <h2 className="sdd-sec-mark">领域需求 <small>{data.domain_requirements.length}</small></h2>
        <button type="button" className="sdd-revise-btn" onClick={() => onRevise('领域需求', '调整领域需求及关联的验收标准：')}><PenLine size={12}/>修订</button>
      </div>
      <div className="sdd-items">
        {data.domain_requirements.map(dr => <div className="sdd-item-row" key={dr.id}>
          <code>{dr.id}</code>
          <div><strong>{dr.title}</strong><p>{dr.requirement}</p></div>
          <span className="sdd-trace-links">{dr.ac_ids.map(id =>
            <button type="button" key={id} className="sdd-ref-link" onClick={() => onTrace('spec', id)}>{id}</button>)}</span>
        </div>)}
      </div>
    </section>}

    <section id="sec-ac" className="sdd-sec">
      <div className="sdd-sec-head">
        <h2 className="sdd-sec-mark">验收标准 <small>{data.acceptance_criteria.length}</small></h2>
        <button type="button" className="sdd-revise-btn" onClick={() => onRevise('验收标准', '补充或调整验收标准：')}><PenLine size={12}/>修订</button>
      </div>
      <div className="sdd-items">
        {data.acceptance_criteria.map(ac => <div key={ac.id} id={'item-' + ac.id} className={'sdd-item-row' + (spotlight === ac.id ? ' spotlight' : '')}>
          <code>{ac.id}</code>
          <div>
            <strong>{ac.scenario}</strong>
            <p>{ac.criterion}</p>
            {!!changes.length && <span className="sdd-trace-links sdd-follow">
              {changes.filter(cp => cp.ac_ids.includes(ac.id)).map(cp =>
                <button type="button" className="sdd-ref-link" title={cp.file} key={cp.id} onClick={() => onTrace('design', cp.id)}>{cp.id}<ArrowUpRight size={12}/></button>)}
            </span>}
          </div>
          <span className="sdd-item-right">
            <span>{ac.scope || '通用'}</span>
            <button type="button" className="sdd-revise-btn" aria-label={'修订 ' + ac.id} onClick={() => onRevise(`${ac.id} · ${ac.scenario}`, `针对 ${ac.id}：`)}>
              <PenLine size={12}/>
            </button>
          </span>
        </div>)}
      </div>
    </section>

    <section id="sec-scope" className="sdd-sec">
      <div className="sdd-sec-head">
        <h2 className="sdd-sec-mark">改动范围</h2>
      </div>
      <dl className="sdd-kv" style={{ marginBottom: 20 }}>
        {data.feasibility && <><dt>可行性</dt><dd>{data.feasibility}</dd></>}
        {!!data.impact.scenarios.length && <><dt>涉及场景</dt><dd>{data.impact.scenarios.join(' · ')}</dd></>}
        {!!data.impact.flows.length && <><dt>涉及流程</dt><dd>{data.impact.flows.join(' · ')}</dd></>}
        {!!data.non_goals.length && <><dt>保持不变</dt>
          <dd>{data.non_goals.map((x, i) => <div key={i}>— {x}</div>)}</dd></>}
      </dl>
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

function DesignView({ data, cases, spotlight, onRevise, onTrace }: { data: DesignData; cases: DtData['cases'] } & ViewCallbacks) {
  const initialCp = data.final_cps.some(c => c.id === spotlight) ? spotlight : (data.final_cps[0]?.id ?? '')
  const [openCp, setOpenCp] = useState(initialCp)
  const hasLifecycle = data.state_contracts.length > 0

  return <>
    <section id="sec-solution" className="sdd-sec">
      <div className="sdd-sec-head">
        <h2 className="sdd-sec-mark">选定方案</h2>
        <button type="button" className="sdd-revise-btn" onClick={() => onRevise('方案决策', '调整技术方案：')}><PenLine size={12}/>修订</button>
      </div>
      <p className="sdd-choice">{data.solution.selected}</p>
      <p className="sdd-prose" style={{ color: 'var(--soft)' }}>{data.solution.rationale}</p>
      {data.reuse.length > 0 && <details className="sdd-fold"><summary>复用的现有机制（{data.reuse.length}）<ChevronDown size={13}/></summary><dl className="sdd-kv" style={{ marginTop: 12 }}>
        {data.reuse.map((r, i) => <div key={i} style={{ display: 'contents' }}>
          <dt>{i === 0 ? '复用机制' : ''}</dt>
          <dd><strong>{r.mechanism}</strong>{r.location ? <> · <FilePath file={r.location}/></> : null} — {r.usage}</dd>
        </div>)}
      </dl></details>}
      {data.solution.alternatives.length > 0 && <details className="sdd-fold">
        <summary>未采纳方案（{data.solution.alternatives.length}）<ChevronDown size={13}/></summary>
        <div className="sdd-fold-body">
          {data.solution.alternatives.map((a, i) => <div key={i}><strong>{a.name}</strong>：{a.rejected_reason}</div>)}
        </div>
      </details>}
    </section>

    <section id="sec-flow" className="sdd-sec">
      <div className="sdd-sec-head">
        <h2 className="sdd-sec-mark">调用流程</h2>
        <button type="button" className="sdd-revise-btn" onClick={() => onRevise('流程变化', '调整调用流转：')}><PenLine size={12}/>修订</button>
      </div>
      <div className="sdd-flows">
        <div><span className="sdd-flow-label">修改前</span><pre className="sdd-flow-pre">{data.flow.current}</pre></div>
        <div><span className="sdd-flow-label">修改后</span><pre className="sdd-flow-pre">{data.flow.target}</pre></div>
      </div>
    </section>

    {(!!data.architecture?.length || !!data.data_structures?.length) && <section id="sec-architecture" className="sdd-sec">
      <div className="sdd-sec-head">
        <h2 className="sdd-sec-mark">模块与数据结构</h2>
        <button type="button" className="sdd-revise-btn" onClick={() => onRevise('模块与数据结构', '调整职责与数据流：')}><PenLine size={12}/>修订</button>
      </div>
      <dl className="sdd-kv">
        {!!data.architecture?.length && <><dt>模块职责</dt><dd>
          {data.architecture.map((m, i) => <div key={i} className="sdd-design-row"><strong>{m.module}</strong>　{m.responsibility}
            {m.interface && <p>{m.interface}</p>}</div>)}
        </dd></>}
        {!!data.data_structures?.length && <><dt>关键数据</dt><dd>
          {data.data_structures.map((d, i) => <div key={i} className="sdd-design-row"><code>{d.name}</code>　{d.fields}
            {d.lifetime && <p>{d.lifetime}</p>}</div>)}
        </dd></>}
      </dl>
    </section>}

    {!!data.algorithms?.length && <section id="sec-algorithms" className="sdd-sec">
      <div className="sdd-sec-head">
        <h2 className="sdd-sec-mark">核心算法</h2>
        <button type="button" className="sdd-revise-btn" onClick={() => onRevise('核心算法', '调整算法、精度或边界条件：')}><PenLine size={12}/>修订</button>
      </div>
      {data.algorithms.map((a, i) => <div key={i} className="sdd-contract">
        <h3>{a.name}</h3>
        <pre className="sdd-flow-pre">{a.formula}</pre>
        <dl className="sdd-kv">
          <dt>参数与单位</dt><dd>{a.parameters}</dd>
          <dt>精度与取整</dt><dd>{a.precision}</dd>
          <dt>边界条件</dt><dd>{a.boundaries}</dd>
        </dl>
      </div>)}
    </section>}

    {hasLifecycle && <section id="sec-lifecycle" className="sdd-sec">
      <div className="sdd-sec-head">
        <h2 className="sdd-sec-mark">共享状态与并发约束</h2>
        <button type="button" className="sdd-revise-btn" onClick={() => onRevise('生命周期与防死锁契约', '修订共享状态生命周期或并发锁约束：')}><PenLine size={12}/>修订</button>
      </div>
      {data.state_contracts.map((sc, i) => <div key={i} className="sdd-contract">
        <div className="sdd-contract-head">
          <code>{sc.resource}</code>
          <span>{STATE_KIND_LABELS[sc.kind]}</span>
          {sc.contexts.length > 0 && <span>· {sc.contexts.join(' / ')}</span>}
        </div>
        <div className="sdd-timeline">
          <div className="sdd-tl-node"><small><i/>初始化</small><span>{sc.lifecycle.init || '—'}</span></div>
          <div className="sdd-tl-node"><small><i/>置位</small><span>{sc.lifecycle.acquire || '—'}</span></div>
          <div className="sdd-tl-node"><small><i/>正常释放</small><span>{sc.lifecycle.release || '—'}</span></div>
          <div className="sdd-tl-node fault"><small><i/>异常清理</small><span>{sc.lifecycle.fault_cleanup || '—'}</span></div>
        </div>
        <div className="sdd-delta-callout">
          <small>防死锁约束</small>
          {sc.concurrency_rule}
        </div>
      </div>)}
    </section>}

    <section id="sec-cp" className="sdd-sec">
      <div className="sdd-sec-head">
        <h2 className="sdd-sec-mark">修改点 <small>{data.final_cps.length}</small></h2>
      </div>
      <div className="sdd-acc">
        {data.final_cps.map(cp => {
          const expanded = openCp === cp.id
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
                {cp.exception && <><dt>异常与回退</dt><dd>{cp.exception}</dd></>}
                {cp.compatibility && <><dt>芯片 / 兼容</dt><dd>{cp.compatibility}</dd></>}
              </dl>
              <div className="sdd-acc-foot">
                <span className="sdd-trace-links">
                  验收标准
                  {cp.ac_ids.map(ac => <button key={ac} type="button" className="sdd-ref-link" onClick={() => onTrace('spec', ac)}>{ac}</button>)}
                </span>
                {!!cases.length && <span className="sdd-trace-links sdd-follow">
                  {cases.filter(t => t.cp_ids.includes(cp.id)).map(t =>
                    <button type="button" className="sdd-ref-link" title={t.title} key={t.id} onClick={() => onTrace('dt', t.id)}>{t.id}<ArrowUpRight size={12}/></button>)}
                </span>}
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
        <h2 className="sdd-sec-mark">修改边界与验证策略</h2>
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
          {data.test_plan.map((t, i) => <div key={i}>
            <span className="sdd-trace-links">
              <button type="button" className="sdd-ref-link" onClick={() => onTrace('design', t.cp_id)}>{t.cp_id}</button>
              {t.ac_ids.map(id => <button key={id} type="button" className="sdd-ref-link" onClick={() => onTrace('spec', id)}>{id}</button>)}
            </span>　{t.scenarios.join(' · ')}<p>观测　{t.observation}</p>
          </div>)}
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
        <h2 className="sdd-sec-mark">变更摘要</h2>
      </div>
      <p className="sdd-prose">{data.summary}</p>
      {out.length > 0 && <div className="sdd-delta-callout" role="alert">
        <small>超出修改范围</small>
        以下文件超出详设白名单，请核实或让 Codex 回退：{out.join('、')}
      </div>}
    </section>

    <section id="sec-files" className="sdd-sec">
      <div className="sdd-sec-head">
        <h2 className="sdd-sec-mark">文件差异 <small>{files.length}</small></h2>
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
        <h2 className="sdd-sec-mark">修改点核对</h2>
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
        <h2 className="sdd-sec-mark">用例设计概览 <small>未执行</small></h2>
      </div>
      <p className="sdd-prose">{data.summary}</p>
      {data.code_gaps.length > 0 && <div className="sdd-delta-callout" role="alert">
        <small>待补充的代码逻辑</small>
        {data.code_gaps.join('；')}
      </div>}
    </section>

    <section id="sec-dt-cases" className="sdd-sec">
      <div className="sdd-sec-head">
        <h2 className="sdd-sec-mark">行为用例 <small>{data.cases.length}</small></h2>
      </div>
      <div className="sdd-acc">
        {data.cases.map(item => {
          const expanded = openCase === item.id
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
                <small>预期行为</small>
                {item.expected_behavior}
              </div>
              <div className="sdd-acc-foot">
                <span className="sdd-trace-links">
                  关联条目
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
        <h2 className="sdd-sec-mark">验收覆盖矩阵</h2>
      </div>
      <div className="sdd-items">
        {data.coverage.map(c => <div key={c.ac_id} className="sdd-item-row">
          <button type="button" className="sdd-ref-link" style={{ justifySelf: 'start' }} onClick={() => onTrace('spec', c.ac_id)}>{c.ac_id}</button>
          <div>
            <div className="sdd-trace-links">
              {c.case_ids.length ? c.case_ids.map(id =>
                <button key={id} type="button" className="sdd-ref-link" onClick={() => onTrace('dt', id)}>{id}</button>) : '暂无用例'}
            </div>
            <p className="sdd-trace-links">
              对应 CP：{c.cp_ids.map(cp => <button key={cp} type="button" className="sdd-ref-link" onClick={() => onTrace('design', cp)}>{cp}</button>)}
            </p>
          </div>
          <span className="sdd-item-right"><span className={c.covered ? 'ok' : 'bad'}>{c.covered ? '已覆盖' : c.case_ids.length ? '待补充' : '未覆盖'}</span></span>
        </div>)}
      </div>
    </section>
  </>
}

interface Props extends ViewCallbacks {
  run: SddRun
  step: SddStep
  raw: boolean
  onAcceptAssumptions?: () => void
}

export function StepContent({ run, step, raw, spotlight, onRevise, onTrace, onAcceptAssumptions }: Props) {
  const entry = run.steps[step]
  if (!entry.data) return null
  if (raw) {
    return <div className="sdd-raw-wrap">
      <pre className="sdd-raw-pre">{run.markdowns?.[step] || renderMarkdown(run, step)}</pre>
    </div>
  }
  const cb = { spotlight, onRevise, onTrace }
  return <>
    {step === 'spec' && <SpecView data={entry.data as SpecData} rawReq={run.raw_requirement} files={run.requirement_files}
      changes={stepCurrent(run, 'design') && !requiredStep(run, 'design') ? run.steps.design.data!.final_cps : []}
      onAcceptAssumptions={onAcceptAssumptions} {...cb}/>}
    {step === 'design' && <DesignView data={entry.data as DesignData}
      cases={stepCurrent(run, 'dt') && !requiredStep(run, 'dt') ? run.steps.dt.data!.cases : []} {...cb}/>}
    {step === 'code' && <CodeView data={entry.data as CodeData} diff={run.diff || ''} {...cb}/>}
    {step === 'dt' && <DtView data={entry.data as DtData} {...cb}/>}
  </>
}
