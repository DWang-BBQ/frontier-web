import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowUp, ArrowUpRight, Copy, X } from 'lucide-react'
import { STEP_META, blockingQuestions, currentReview, type ChatMode, type SddRevision, type SddRun, type SddStep } from './model'

const SUGGESTIONS: Record<SddStep, Record<ChatMode, string[]>> = {
  spec: {
    ask: ['逐条核对行为差分与源码证据', '有没有遗漏芯片或异常边界？'],
    revise: ['确认按默认假设闭环待澄清问题', '补充非目标边界与异常验收项'],
  },
  design: {
    ask: ['是否存在持锁调外部接口或死锁隐患？', '解释当前方案相对备选的取舍'],
    revise: ['补齐核心算法的参数单位与边界处理', '明确失败与超时后的状态恢复路径'],
  },
  code: {
    ask: ['逐个 Final CP 核对代码是否完全对齐详设', '哪些分支最值得本地优先单步验证？'],
    revise: ['回退超出详设白名单的文件改动', '补齐异常分支的回滚与日志'],
  },
  dt: {
    ask: ['生命周期异常清理是否全部测到？', '非目标芯片回归用例怎么打桩最轻？'],
    revise: ['补充并发重入与异步超时恢复用例', '补充跨平台兼容性回归用例'],
  },
}

interface Props {
  run: SddRun
  step: SddStep
  turns: SddRevision[]
  scope: string
  prefill: string
  busy: boolean
  error: string
  demo: boolean
  onClearScope: () => void
  onSend: (mode: ChatMode, message: string) => Promise<boolean>
  onClose: () => void
  copy: (value: string, msg?: string) => void
}

export function AgentDrawer({
  run, step, turns, scope, prefill, busy, error, demo, onClearScope, onSend, onClose, copy,
}: Props) {
  const [mode, setMode] = useState<ChatMode>(scope || prefill ? 'revise' : 'ask')
  const [drafts, setDrafts] = useState({ ask: '', revise: prefill })
  const draft = drafts[mode]
  const message = (text: string) => {
    const value = text.trim()
    return scope && value && !value.includes(scope) ? `[${scope}] ${value}` : value
  }
  const tooLong = Array.from(message(draft)).length > 4000
  const setDraft = (value: string) => setDrafts(prev => ({ ...prev, [mode]: value }))
  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const meta = STEP_META[step]
  const blockers = step === 'spec' ? blockingQuestions(run.steps.spec.data) : []
  const question = step === 'spec' && run.steps.spec.data?.open_questions.find(q => q.id === scope)

  useEffect(() => {
    inputRef.current?.focus({ preventScroll: true })
  }, [])

  useLayoutEffect(() => {
    const el = listRef.current
    if (el && turns.length) el.scrollTop = el.scrollHeight
  }, [turns.length, busy, error])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.isComposing && !document.querySelector('.wb-overlay')) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  async function submit(text: string) {
    const finalMsg = message(text)
    if (busy || !finalMsg || tooLong) return
    if (await onSend(mode, finalMsg)) {
      setDrafts(prev => prev[mode] === text ? { ...prev, [mode]: '' } : prev)
    }
    inputRef.current?.focus({ preventScroll: true })
  }

  const review = step === 'design' && currentReview(run)?.data
  const starters = (question || (review && scope)) && mode === 'revise' ? []
    : review && mode === 'ask' ? ['解释设计检视的依据与影响范围', '怎样验证这份设计的异常路径？']
    : step === 'spec' && mode === 'revise' && blockers.length > 0
    ? blockers.map(q => `回复 ${q.id}：采用「${q.default_assumption}」`)
    : SUGGESTIONS[step][mode]

  return <aside className="sdd-drawer" aria-label="与 Codex 交流或修订">
    <header className="sdd-drawer-head">
      <img src="/frontier.svg" alt=""/>
      <strong>{demo ? 'Codex 示例' : 'Codex'}</strong>
      <span>{meta.label} · v{run.steps[step].version}</span>
      <button type="button" aria-label="关闭 Codex 面板" onClick={onClose}><X size={17}/></button>
    </header>

    {scope && <div className="sdd-drawer-scope">
      <span>当前条目 · {scope}</span>
      <button type="button" onClick={() => {
        if (drafts.revise === prefill) setDrafts(prev => ({ ...prev, revise: '' }))
        onClearScope()
      }}>清除</button>
    </div>}

    <div className="sdd-drawer-log" ref={listRef} role="log">
      {!turns.length && !busy && <div className="sdd-welcome">
        <h3>{question ? question.question : mode === 'revise' ? '想调整哪里？' : '想确认哪一点？'}</h3>
        <p>{mode === 'ask' ? '可以追问依据、影响范围或验证方法。'
          : question ? '可以采用默认假设，也可以改写下方答复。'
          : step === 'code' && !demo ? '发送后，Codex 会在当前开发分支修改代码。'
          : '发送修订意见后，相关的下游步骤会提示重新同步。'}</p>
        {starters.map(q => <button key={q} type="button" onClick={() => { setDraft(q); inputRef.current?.focus() }}>
          <span>{q}</span><ArrowUpRight size={14}/>
        </button>)}
      </div>}

      {turns.length > 0 && <div className="sdd-turns">
        {turns.map(t => <div key={t.id}>
          <div className="sdd-turn-q">{t.prompt}</div>
          <div className="sdd-turn-a">
            <div className="sdd-turn-meta">
              <span>{t.mode === 'revise' ? '修订' : '追问'} · v{t.version_after}</span>
              <button type="button" title="复制答复" aria-label="复制答复" onClick={() => copy(t.answer)}><Copy size={12}/></button>
            </div>
            {t.answer}
          </div>
        </div>)}
      </div>}

      {busy && <p className="sdd-hint" style={{ marginTop: 18 }}>
        {mode === 'revise' ? 'Codex 正在修订当前阶段产物…' : 'Codex 正在查阅上下文…'}
      </p>}
      {error && <p role="alert" className="sdd-error">{error}</p>}
    </div>

    <footer className="sdd-drawer-foot">
      <div className="sdd-composer">
        <textarea ref={inputRef} rows={2} maxLength={4000} aria-label="向 Codex 发送指令"
          value={draft} onChange={e => setDraft(e.target.value)}
          placeholder={mode === 'revise' ? `输入对${scope || meta.label}的修订意见…` : `追问${scope || meta.label}的细节或依据…`}
          onKeyDown={e => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              submit(draft)
            }
          }}/>
        <div className="sdd-composer-bar">
          <div className="sdd-mode-pair" role="group" aria-label="交互模式">
            <button type="button" aria-pressed={mode === 'ask'} disabled={busy} onClick={() => setMode('ask')}>追问</button>
            <button type="button" aria-pressed={mode === 'revise'} disabled={busy} onClick={() => setMode('revise')}>修订</button>
          </div>
          <button type="button" className="sdd-send" disabled={busy || !draft.trim() || tooLong} aria-label="发送" onClick={() => submit(draft)}>
            <ArrowUp size={15}/>
          </button>
        </div>
      </div>
      <p className="sdd-composer-note">
        {tooLong ? '含当前条目在内，指令限 4,000 字，请精简。'
          : demo ? '离线示例 · 修改保存在本机浏览器' : mode === 'revise' ? '修订上游后将自动标示下游需同步' : '只读追问 · 不改动当前文档或分支'}
      </p>
    </footer>
  </aside>
}
