import { ALL_STATUSES, PROFILE_NAME, type TaskStatus, type TaskType, type WorkbenchTask } from './data.ts'

export const phases = ['需求分析', '详细设计', '代码开发', 'DT 门禁', 'BBIT', '已交付']
export const priorities = ['未设置', '低', '中', '高', '紧急']
export const delivery = ['需求已确认', '设计已检视', '代码已合入', 'DT 已通过', 'BBIT 已验证']
export const diagnosis = ['复现条件', '定位假设', '根因分析', '解决方案', '回归结果']
export type View = 'mine' | 'watch' | 'closed' | 'all'
export type Sort = 'priority' | 'due' | 'recent'
export type Mode = 'progress' | 'note' | 'sync' | 'ask'
export interface Tracking {
  pin?: number
  watch?: boolean
  priority?: number
  due?: string
  next?: string
  wait?: string
  remind?: string
  version?: string
  phase?: number
  severity?: string
  unread?: boolean
  checks?: string[]
  findings?: Record<string,string>
  related?: string[]
  changed?: number
  notes?: {time:string; text:string}[]
  drafts?: Partial<Record<Mode,string>>
}
export interface Tracked extends WorkbenchTask { personal: Tracking }
export type Change = (id:string, data:Tracking) => void

export function day(offset=0, now=new Date()) {
  const pad = (n:number) => String(n).padStart(2,'0')
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate()+offset)
  return [d.getFullYear(),pad(d.getMonth()+1),pad(d.getDate())].join('-')
}

export function shortDate(value:string) {
  if (value===day()) return '今天'
  if (value===day(1)) return '明天'
  return value.slice(0,4)===day().slice(0,4) ? value.slice(5).replace('-','/') : value
}

export function track(task:WorkbenchTask, personal:Tracking = {}):Tracked {
  return {...task,personal:{
    phase:task.status==='已闭环'?5:task.status==='待验证'?4:task.status==='进行中'?2:0,
    changed:Date.now(),
    ...personal,
  }}
}

// Sample feeds remain local. Their external IDs are the same IDs used by runs and SDD.
function example(type:TaskType, number:number, title:string, spec:string, status:TaskStatus,
  progress:string, personal:Tracking):Tracked {
  return track({
    id:type+'-'+String(number).padStart(3,'0'),type,title,spec,status,
    stageId:'stage-01',assignee:PROFILE_NAME,domain:'射频算法',updatedAt:'今天',
    repoPath:'/workspace/rf_dpd_core',sshHost:'dev@rf-lab-01',linkedPaId:null,
    targetMetrics:[],reviewSnippet:null,
    timeline:[{author:PROFILE_NAME,time:'今天',tag:'示例进展',content:progress}],
  },personal)
}

function planExamples() {
  return [
    example('REQ',23,'AI4D · ET 动态调压','根据功率回退动态调整功放漏压。每个 Symbol 执行快速保护，满窗后生成调压目标，验证边界工况下的保护与恢复。','进行中',
      '已完成需求拆解，待确认快速保护与联合调压的约束边界。',{pin:1,watch:true,priority:3,phase:1,version:'27B',due:day(8),next:'检视保护触发条件及异常恢复路径',checks:[delivery[0]]}),
    example('REQ',22,'LMBA 双路输入幅相校准','对比两路输入的相对幅度和相位，输出不同功率点的 CP 校准曲线。','进行中',
      '校准曲线已对齐，正在补充低功率段的边界测试。',{phase:2,priority:2,version:'27B',due:day(12),next:'补齐低功率段用例'}),
    example('REQ',21,'宽带 DPD 记忆深度自适应','针对宽带场景评估不同记忆深度下的资源消耗和线性度。','待分诊',
      '待确认功耗目标与仿真基线。',{priority:1,version:'28A',due:day(31)}),
  ]
}

export const DTS_SAMPLE_IDS = new Set(['ISS-053', 'ISS-052', 'ISS-051', 'ISS-050', 'ISS-049', 'ISS-044'])

function dtsExamples() {
  return [
    example('ISS',53,'双频单发时 NCGL 参数映射不一致','8211 在 BANDB 1L 场景新增 NCGL 映射，6229 对称路径未同步，需要确认两平台的预期行为。','进行中',
      '已定位到平台映射差异，等待确认 6229 的配置策略。',{pin:1,priority:4,watch:true,severity:'严重',due:day(),next:'对比 8211 与 6229 的映射表',findings:{复现条件:'双频单发 · BANDB 1L'}}),
    example('ISS',52,'ET 调压切换后首个窗口统计异常','重配载波后首个平均窗口计数未对齐，需对比前后两次配置。','待分诊',
      '测试侧已补充配置切换前后的日志。',{priority:3,severity:'严重',unread:true,due:day(1)}),
    example('ISS',51,'CFR 削峰后 EVM 短时抬升','大带宽切换到双载波后首帧 EVM 抬升，需确认削峰阈值。','待分诊',
      '新增双载波复现样本。',{priority:2,severity:'一般',unread:true,due:day(3)}),
    example('ISS',50,'功放回退时 DPD 系数更新超时','降低输入功率后偶发系数更新超时，初步排查反馈采样时序。','进行中',
      '已排除采样中断丢失，正在核对超时判定。',{priority:3,severity:'一般',due:day(-1),watch:true}),
    example('ISS',49,'高温重启后 PA 曲线采集失败','高温环境下重启后首次采集参数异常。','待验证',
      '已修订采集顺序，等待高温回归。',{priority:2,severity:'一般',due:day(4),wait:'测试侧提供高温环境'}),
    example('ISS',44,'单板切换后残留历史采样','切换单板后清除上一轮采样缓存。','已闭环',
      '单板连续切换回归通过。',{severity:'一般',priority:1}),
  ]
}

export function restoreWork(tasks:(WorkbenchTask & {personal?:Tracking})[], seeded:boolean) {
  const defaults:Record<string,Tracking> = {
    'REQ-012':{phase:4,priority:3,watch:true,version:'27B',due:day(2),next:'复测右邻道 ACLR',changed:Date.now()-600000},
    'REQ-019':{phase:0,priority:2,version:'28A',due:day(22),changed:Date.now()-86400000},
    'ISS-045':{priority:2,watch:true,severity:'一般',changed:Date.now()-2100000},
    'ISS-048':{priority:3,watch:true,severity:'严重',changed:Date.now()-7200000},
  }
  const restored = tasks.map(t=>track(t,t.personal ?? defaults[t.id]))
  if (seeded) return restored
  const ids = new Set(tasks.map(t=>t.id))
  const samples = [...planExamples(), ...dtsExamples()].filter(t=>!ids.has(t.id))
  const pr = samples.find(t=>t.id==='REQ-023')
  const issue = samples.find(t=>t.id==='ISS-052')
  if (pr && issue) { pr.personal.related=[issue.id]; issue.personal.related=[pr.id] }
  return [...restored, ...samples]
}

export function stage(t:Tracked) {
  return t.type==='REQ' ? phases[t.personal.phase ?? 0] : t.status
}
export const finished = (t:Tracked)=>t.type==='REQ' ? t.personal.phase===phases.length-1 : t.status==='已闭环'
export const mine = (t:Tracked)=>t.assignee===PROFILE_NAME && !finished(t)
export const views:Record<View,(t:Tracked)=>boolean> = {
  mine, watch:t=>!!t.personal.watch, closed:finished, all:()=>true,
}
export const latest = (t:Tracked) => t.timeline[0]?.content || t.spec
export const overdue = (t:Tracked, today:string)=>!finished(t) && !!t.personal.due && t.personal.due<today
export function group(t:Tracked,today:string) {
  if (finished(t)) return stage(t)
  if (t.personal.pin) return '置顶'
  if (t.personal.remind && t.personal.remind<=today) return '到期提醒'
  if (t.personal.remind) return '已延后'
  if (t.personal.wait) return '等待他人'
  if (t.type==='REQ') return t.personal.phase===0 ? '待启动' : '进行中'
  return t.status==='待分诊' ? '新分配' : t.status==='进行中' ? '处理中' : t.status
}
export function groupsFor(type:TaskType,board:boolean) {
  if (board) return type==='REQ' ? phases : ALL_STATUSES
  return ['置顶','到期提醒',...(type==='REQ' ? ['进行中','待启动'] : ['新分配','处理中','待验证']),
    '等待他人','已延后',type==='REQ'?'已交付':'已闭环']
}
export function compare(a:Tracked,b:Tracked,sort:Sort) {
  const x=a.personal,y=b.personal
  const pinned=(y.pin??0)-(x.pin??0)
  const due=(x.due||'9999').localeCompare(y.due||'9999')
  const priority=(y.priority??0)-(x.priority??0)
  const recent=(y.changed??0)-(x.changed??0)
  return pinned || (sort==='recent'?recent:sort==='due'?due:priority) || priority || due
}

export function relate(tasks:Tracked[],a:string,b:string,link:boolean) {
  if(a===b || !tasks.some(t=>t.id===a) || !tasks.some(t=>t.id===b)) return tasks
  return tasks.map(t=>{
    if(t.id!==a && t.id!==b) return t
    const id=t.id===a?b:a
    const others=(t.personal.related??[]).filter(x=>x!==id)
    return {...t,personal:{...t.personal,related:link?[...others,id]:others}}
  })
}

export function record(t:Tracked, mode:Exclude<Mode,'ask'>, text:string, status?:TaskStatus, now=new Date()):Tracked {
  const content=text.trim()
  const sync=mode==='sync'
  if((sync && t.type!=='ISS') || (mode==='progress' && t.type!=='REQ')) return t
  const changed=sync && status && status!==t.status
  if(!content && !changed) return t
  const time=day(0,now)+' '+now.toTimeString().slice(0,5)
  const personal={...t.personal,drafts:{...t.personal.drafts,[mode]:''}}
  if(mode==='note') return {...t,personal:{...personal,notes:[{time,text:content},...personal.notes??[]]}}
  const entry={time,author:PROFILE_NAME,tag:sync?'DTS 模拟更新':'个人进展',
    content:[changed?t.status+' → '+status:'',content].filter(Boolean).join('\n')}
  return {...t,personal:{...personal,changed:now.getTime()},updatedAt:time,status:changed?status:t.status,timeline:[entry,...t.timeline]}
}
