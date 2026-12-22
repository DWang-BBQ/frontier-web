export interface DtsMeta {
  dtsBizNo: string
  statusCode: string
  statusName: string
  flowState: string
  flowStateName: string
  severityCode: string
  severityName: string
  product: string
  version: string
  handler?: string
  creator?: string
  createdAt?: string
  hasDraft?: boolean
  configIncomplete?: boolean
  configMissingReason?: string
}

export interface DtsTicket {
  id: string
  title: string
  status: string
  statusName: string
  flowState: string
  flowStateName: string
  severity: string
  severityName: string
  product: string
  version: string
  url: string
  handler?: string
  creator?: string
  createdAt?: string
}

export interface DtsTicketsResponse {
  tickets: DtsTicket[]
  total: number
  page: number
  pageSize: number
  filter: string
}

export interface DtsAttachmentItem {
  fileUrl: string
  fileName: string
  fileSize?: string
  nodeName?: string
  uploadedBy?: string
  uploadedAt?: string
  isTestReport?: boolean
  status?: 'uploaded' | 'uploading' | 'failed'
}

export interface DtsNodeRecord {
  nodeCode: string
  nodeName: string
  handler: string
  handledAt: string
  eventName?: string
  reasonAnalysis?: string
  modifyDocument?: string
  achieveDescribe?: string
  testReport?: string
  testSuggest?: string
  reviewerSuggest?: string
  handleSuggest?: string
  extraFields?: { label: string; value: string }[]
}

export interface DtsFlowLog {
  time: string
  fromNode: string
  toNode: string
  eventName: string
  actor: string
  comment?: string
}

export interface DtsBizLog {
  time: string
  actor: string
  field: string
  oldValue: string
  newValue: string
}

export interface DtsRelatedTicket {
  relationType: string
  id: string
  title: string
  statusName: string
  flowState: string
}

export interface DtsTicketDetail {
  id: string
  title: string
  flowName: string
  flowState: string
  flowStateName: string
  statusCode: string
  statusName: string
  severity: string
  severityName: string
  product: string
  version: string
  creator: string
  createdAt: string
  currentHandler: string
  remoteUrl: string
  pbiId: string
  detailDesc: string
  recurrenceCondition: string
  recurrenceType: string
  recurrenceTimes: string
  nodeRecords: DtsNodeRecord[]
  flowLogs: DtsFlowLog[]
  bizLogs: DtsBizLog[]
  attachments: DtsAttachmentItem[]
  autoLog: string
  logfilesAndKeywords: string
  relatedTickets: DtsRelatedTicket[]
  hasDraft: boolean
  canTransition: boolean
  transitionDisabledReason: string
}

export interface DtsEventOption {
  eventNo: string
  label: string
  targetNodeNo: string
  targetNodeName: string
}

export interface DtsFieldOption {
  key: string
  label: string
  children?: DtsFieldOption[]
}

export interface DtsCascadeItem {
  key: string
  value: string | null
  label?: string
}

export type DtsFieldSection = 'flow' | 'locate' | 'modify' | 'test' | 'opinion' | 'other'

export type DtsControlType =
  | 'event'
  | 'handler'
  | 'boolean'
  | 'tristate'
  | 'richtext'
  | 'multiline'
  | 'text'
  | 'select'
  | 'cascade'
  | 'attachment'
  | 'date'
  | 'unknown'

export interface DtsFieldRelation {
  when: {
    fieldId: string
    equals?: unknown
    notEquals?: unknown
    in?: unknown[]
  }
  set: {
    hidden?: boolean
    required?: boolean
    options?: DtsFieldOption[]
  }
  unresolved?: boolean
}

export interface DtsFieldSchema {
  fieldId: string
  label: string
  section: DtsFieldSection
  control: DtsControlType
  required: boolean
  hidden?: boolean
  readonly?: boolean
  editable?: boolean
  placeholder?: string
  help?: string
  options?: DtsFieldOption[]
  cascadeKeys?: string[]
  cascadeLabels?: string[]
  relations?: DtsFieldRelation[]
  booleanLabels?: [string, string]
  dependencyParentFields?: string[]
  optionChildrenFields?: string[]
  cfSearcherType?: string
  cascadeDependencies?: Record<string, {
    parentFields: string[]
    children: string[]
    required: boolean
    productType?: string
  }>
}

export interface DtsDraftData {
  source: string
  updatedAt: string
  eventNo?: string
  nodeCode: string
  handler: string
  values: Record<string, unknown>
}

export interface DtsTransitionConfig {
  id: string
  title: string
  flowState: string
  flowStateName: string
  currentNodeCode: string
  currentNodeName: string
  currentHandler: string
  canEdit: boolean
  readOnlyReason: string
  pbiId: string
  product: string
  version: string
  events: DtsEventOption[]
  fields: DtsFieldSchema[]
  initialValues: Record<string, unknown>
  draft?: DtsDraftData | null
  detail?: DtsTicketDetail
  isDemo?: boolean
}

export interface DtsHandlerCandidate {
  name: string
  employeeId: string
  team: string
}
