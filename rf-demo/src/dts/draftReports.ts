import type { DtsAttachmentItem, DtsTransitionConfig } from './types.ts'

// DTS only accepts fileUrl, fileName and fileSize. Keep the user's designation
// separate from the wire format, and never reconstruct an absent attachment.
type Scope = Pick<DtsTransitionConfig, 'id' | 'currentNodeCode' | 'currentHandler' | 'isDemo'>

function key(scope: Scope) {
  return 'frontier.dts.reportFlags.v1.' + JSON.stringify([
    !!scope.isDemo, scope.id, scope.currentNodeCode, scope.currentHandler,
  ])
}

function identity(file: DtsAttachmentItem) {
  return JSON.stringify([file.fileUrl, file.fileName, file.fileSize ?? ''])
}

export function rememberReportFlags(scope: Scope, attachments: DtsAttachmentItem[], storage?: Storage): boolean {
  const flags = attachments.filter(file => typeof file.isTestReport === 'boolean')
    .map(file => [identity(file), file.isTestReport])
  try {
    const store = storage ?? localStorage
    if (flags.length) store.setItem(key(scope), JSON.stringify(Object.fromEntries(flags)))
    else store.removeItem(key(scope))
    return true
  } catch {
    return false
  }
}

export function restoreReportFlags(scope: Scope, attachments: DtsAttachmentItem[], storage?: Storage): DtsAttachmentItem[] {
  try {
    const flags = JSON.parse((storage ?? localStorage).getItem(key(scope)) || '{}')
    return attachments.map(file => {
      const flag = flags[identity(file)]
      return typeof flag === 'boolean' && file.isTestReport === undefined
        ? { ...file, isTestReport: flag } : file
    })
  } catch {
    return attachments
  }
}
