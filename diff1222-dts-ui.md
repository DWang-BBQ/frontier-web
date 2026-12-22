# DTS 前端显示同步补丁 · 2026-12-22

适用于 12 月 22 日生产端回传的 28 块补丁对应版本。已拉取本次 `main` 更新的工作区请跳过此补丁。

- 列表和看板为单号、状态和操作按钮留出空间。详情的长标题区域可滚动，页签保持可见。
- 走单页分开显示当前节点和下一节点。快填字段按内容宽度排列，长单选项可移到字段名下方。
- 级联选择、富文本、附件和核对弹窗适配长内容与窄屏。单行输入框保留编辑方式，悬停可查看完整值。

## 文件范围

以下路径相对于 `rf-demo`。补丁只包含 4 个展示文件，共增加 425 行、删除 136 行。保留生产版走单逻辑和下拉框清空按钮结构。无后端、接口、字段映射、校验、草稿或提交逻辑改动。

| 文件 | 应用前 Git blob | 应用后 Git blob |
| --- | --- | --- |
| `src/dts/DtsDetailDrawer.tsx` | `1461491acd84` | `3b73f7d2783f` |
| `src/dts/DtsTicketRow.tsx` | `cac4b6e47f75` | `23bd436584cc` |
| `src/dts/DtsTransitionWorkspace.tsx` | `5dfd780b9042` | `aef0a3aa0936` |
| `src/dts/dts.css` | `05d47c60bdcb` | `8a85c79befa2` |

走单工作区和下拉框样式与本仓库 `83fbe73` 存在差异。生产版补丁保留原有 `span[role=button]` 样式，本仓库对独立清空按钮的居中调整仅随 Git 代码更新。

## 还原与检查

共 6 块。按编号拼接各块 START 与 END 标记之间的原文，保留空行、行首空格和每块末尾的换行。第 3 至 6 块属于同一个 CSS 文件，请勿逐块执行。完整补丁采用 UTF-8 无 BOM 和 LF 换行。

可在 Git 仓库根目录放置 `diff1222-dts-ui.md`，使用下方 PowerShell 命令提取并预检。示例目标目录为 `rf-demo`。若实际目录为 `front/rf-demo`，请同步调整 `$target`。若仓库根目录直接包含 `src/dts`，将 `$target` 设为 `''`。

```powershell
$target = 'rf-demo'
$source = (Get-Content -LiteralPath './diff1222-dts-ui.md' -Raw -Encoding UTF8).Replace("`r`n", "`n")
$parts = [regex]::Matches($source, '(?ms)^<<<FRONT_SYNC_PATCH_CHUNK_(\d+)_OF_6_START>>>\n(.*?)^<<<FRONT_SYNC_PATCH_CHUNK_\1_OF_6_END>>>$')
if ($parts.Count -ne 6) { throw '补丁块不完整' }
$body = ($parts | ForEach-Object { $_.Groups[2].Value }) -join ''
$patch = [IO.Path]::GetTempFileName()
[IO.File]::WriteAllText($patch, $body, [Text.UTF8Encoding]::new($false))
if ((Get-FileHash -LiteralPath $patch -Algorithm SHA256).Hash -ne '38797f5ae503356e674c73804294eeac310586c1edd369f8dd0d41dd15ee08c5') {
  throw '补丁内容或顺序有误'
}
$opts = @()
if ($target) { $opts += "--directory=$target" }
git apply --stat @opts $patch
git apply --check --verbose @opts $patch
if ($LASTEXITCODE -ne 0) { throw '预检失败，请核对目标版本和目录' }
```

核对预检覆盖上表 4 个文件，确认没有跳过或冲突后，在同一 PowerShell 会话运行 `git apply @opts $patch`。用 `git diff --check` 和 `git diff --stat` 复核改动。若已有本地改动，请先比对差异，避免覆盖。

## 验证范围

- 在还原的回传版本上验证补丁可正向应用、反向还原。列表和详情沿用回传前的版本，这两个文件未出现在回传差异中。
- 本仓库前端通过 `npm test`、`npm run test:component`、`npm run test:ui`、`npm run test:traceability`、`npm run lint` 和 `npm run build`。
- 模拟数据覆盖 320 至 1600 像素的 10 种宽度。可用 40 位单号、长中文标签、连续英文和多行选项复核复制按钮、页签、字段换行与核对弹窗。未连接生产服务或提交真实单据。

## 分块补丁

### 1 / 6 · 列表与详情

```diff
[FRONT_SYNC_PATCH_CHUNK_1_OF_6]
<<<FRONT_SYNC_PATCH_CHUNK_1_OF_6_START>>>
diff --git a/src/dts/DtsDetailDrawer.tsx b/src/dts/DtsDetailDrawer.tsx
index 1461491acd84..3b73f7d2783f 100644
--- a/src/dts/DtsDetailDrawer.tsx
+++ b/src/dts/DtsDetailDrawer.tsx
@@ -159,7 +159,7 @@ export function DtsDetailDrawer({ task, close, copy, change, onOpenTransition, o
               {copied ? '已复制' : '复制'}
             </button>
             <span className="dts-badge">{isDemo ? '离线样例' : '远端 DTS'}</span>
-            {detail?.hasDraft && !isClosed && <span className="dts-badge" data-tone="warn">存在远端草稿</span>}
+            {detail?.hasDraft && !isClosed && <span className="dts-badge" data-tone="warn">{isDemo ? '有示例草稿' : '存在远端草稿'}</span>}
             <span className="dts-drawer-spacer"/>
             <button type="button" className="work-icon" aria-label="刷新详情" title="重新加载最新状态" onClick={() => void load(activeId)}>
               <RefreshCw size={15}/>
@@ -173,19 +173,22 @@ export function DtsDetailDrawer({ task, close, copy, change, onOpenTransition, o
             </button>
           </div>

-          <h2>{displayTitle}</h2>
-
-          <div className="dts-drawer-meta">
-            {(detail?.severityName || task.dtsMeta?.severityName) && (
-              <span className="dts-badge" data-tone="danger">{detail?.severityName || task.dtsMeta?.severityName}</span>
-            )}
-            <span className="dts-badge" data-tone={isClosed ? 'ok' : 'accent'}>
-              {[detail?.statusCode, detail?.statusName || detail?.flowStateName].filter(Boolean).join(' · ') || '状态未知'}
-            </span>
-            {detail?.currentHandler && <span>当前处理人：{detail.currentHandler}</span>}
-            {(detail?.product || detail?.version) && <span>{[detail?.product, detail?.version].filter(Boolean).join(' ')}</span>}
-            {detail?.creator && <span>提单人：{detail.creator}</span>}
-            {detail?.createdAt && <span>{detail.createdAt}</span>}
+          <div className="dts-drawer-summary">
+            <h2>{displayTitle}</h2>
+            <div className="dts-drawer-meta">
+              {(detail?.severityName || task.dtsMeta?.severityName) && (
+                <span className="dts-badge" data-tone="danger">{detail?.severityName || task.dtsMeta?.severityName}</span>
+              )}
+              <span className="dts-badge" data-tone={isClosed ? 'ok' : 'accent'}>
+                {[detail?.statusCode, detail?.statusName || detail?.flowStateName].filter(Boolean).join(' · ') || '状态未知'}
+              </span>
+              {(detail?.product || detail?.version) && <span>{[detail?.product, detail?.version].filter(Boolean).join(' ')}</span>}
+            </div>
+            <div className="dts-drawer-people">
+              {detail?.currentHandler && <span>当前处理人 <strong>{detail.currentHandler}</strong></span>}
+              {detail?.creator && <span>提单人 <strong>{detail.creator}</strong></span>}
+              {detail?.createdAt && <time>{detail.createdAt}</time>}
+            </div>
           </div>

           <div className="dts-drawer-tabs" role="tablist" aria-label="DTS 详情页签">
diff --git a/src/dts/DtsTicketRow.tsx b/src/dts/DtsTicketRow.tsx
index cac4b6e47f75..23bd436584cc 100644
--- a/src/dts/DtsTicketRow.tsx
+++ b/src/dts/DtsTicketRow.tsx
@@ -66,14 +66,14 @@ export function DtsTicketRow({ task: t, change, open, copy, onOpenTransition }:
           </div>
         </div>

-        <button type="button" className="dts-title-btn" onClick={() => open(t.id)}>
+        <button type="button" className="dts-title-btn" title={t.title} onClick={() => open(t.id)}>
           <strong>{t.title}</strong>
         </button>

         <div className="dts-row-foot">
           <div className="dts-row-meta">
             {productVersion && <span>{productVersion}</span>}
-            {meta?.handler && <code>{meta.handler}</code>}
+            {meta?.handler && <span>处理人 <code>{meta.handler}</code></span>}
           </div>
           <div className="dts-row-ops">
             <MarkButton kind="watch" task={t} change={change}/>
<<<FRONT_SYNC_PATCH_CHUNK_1_OF_6_END>>>
```

### 2 / 6 · 走单工作区

```diff
[FRONT_SYNC_PATCH_CHUNK_2_OF_6]
<<<FRONT_SYNC_PATCH_CHUNK_2_OF_6_START>>>
diff --git a/src/dts/DtsTransitionWorkspace.tsx b/src/dts/DtsTransitionWorkspace.tsx
index 5dfd780b9042..aef0a3aa0936 100644
--- a/src/dts/DtsTransitionWorkspace.tsx
+++ b/src/dts/DtsTransitionWorkspace.tsx
@@ -1,6 +1,6 @@
 import {
   AlertTriangle, ArrowLeft, ArrowRight, Check, CheckCircle2, Copy, ExternalLink,
-  FilePlus2, FileText, Paperclip, RefreshCw, Save, Trash2, X,
+  FilePlus2, FileText, Paperclip, PanelLeftClose, PanelLeftOpen, RefreshCw, Save, Trash2, X,
 } from 'lucide-react'
 import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
 import { executeDtsTicket, fetchDtsDetail, fetchDtsTransitionConfig, saveDtsDraft } from './api'
@@ -437,6 +437,7 @@ export function DtsTransitionWorkspace({ dtsNo, copy, notify, onBack, onAfterSav
             className="dts-input"
             disabled={disabled}
             value={typeof val === 'string' ? val : ''}
+            title={typeof val === 'string' ? val : undefined}
             placeholder={field.placeholder || '姓名 工号（多人用英文分号分隔）'}
             onChange={e => updateField(field.fieldId, e.target.value)}
           />
@@ -672,6 +673,7 @@ export function DtsTransitionWorkspace({ dtsNo, copy, notify, onBack, onAfterSav
       <input
         type={field.control === 'date' ? 'date' : 'text'}
         className="dts-input"
+        title={typeof val === 'string' ? val : undefined}
         disabled={disabled}
         placeholder={field.placeholder}
         value={typeof val === 'string' ? val : ''}
@@ -689,7 +691,7 @@ export function DtsTransitionWorkspace({ dtsNo, copy, notify, onBack, onAfterSav
     const showEvidenceBar = field.fieldId === 'sTestReport' && config?.currentNodeCode === 'DTS009' && selectedEvent?.eventNo === 'DTSE0910' && values.bIsNoModify === false

     return (
-      <div key={field.fieldId} id={`dts-field-${field.fieldId}`} className="dts-field">
+      <div key={field.fieldId} id={`dts-field-${field.fieldId}`} className="dts-field" data-control={field.control}>
         <div className="dts-field-head">
           <div className="dts-field-label" title={field.fieldId}>
             <span>{displayFieldLabel(field)}</span>
@@ -772,17 +774,20 @@ export function DtsTransitionWorkspace({ dtsNo, copy, notify, onBack, onAfterSav
           <button type="button" className="dts-ws-back" onClick={handleBackClick}>
             <ArrowLeft size={15}/>返回列表
           </button>
-          <code className="dts-id-code">{dtsNo}</code>
-          <button type="button" className="dts-copy-btn" onClick={handleCopyId} aria-label={`复制单号 ${dtsNo}`}>
-            {copied ? <Check size={12}/> : <Copy size={12}/>}
-            {copied ? '已复制' : '复制'}
-          </button>
+          <div className="dts-id-group">
+            <code className="dts-id-code">{dtsNo}</code>
+            <button type="button" className="dts-copy-btn" onClick={handleCopyId} aria-label={`复制单号 ${dtsNo}`}>
+              {copied ? <Check size={12}/> : <Copy size={12}/>}
+              {copied ? '已复制' : '复制'}
+            </button>
+          </div>
           {config?.isDemo && <span className="dts-badge">离线演示模式</span>}
           {dirty ? <span className="dts-badge" data-tone="warn">有未保存的修改</span>
             : draftMeta.applied ? <span className="dts-badge" data-tone="ok">已同步草稿</span> : null}
         </div>
         <div className="dts-ws-bar-right">
           <button type="button" className="dts-op-btn dts-focus-toggle" aria-pressed={focused} onClick={() => setFocused(!focused)}>
+            {focused ? <PanelLeftOpen size={15}/> : <PanelLeftClose size={15}/>}
             {focused ? '显示原单' : '专注填写'}
           </button>
           <button type="button" className="dts-op-btn" onClick={() => void loadConfig()} disabled={loading || dirty || savingDraft || executing} title={dirty ? '请先保存草稿，避免丢失修改' : undefined}>
@@ -861,20 +866,20 @@ export function DtsTransitionWorkspace({ dtsNo, copy, notify, onBack, onAfterSav

             {activeReference && (
               <>
-                <div style={{ marginBottom: 12 }}>
-                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 4 }}>
+                <div className="dts-ref-heading">
+                  <div className="dts-badges">
                     <code className="dts-id-code">{activeReference.id}</code>
                     <span className="dts-badge">{activeReference.statusCode || activeReference.flowStateName}</span>
                     {refTab === 'history' && <span className="dts-badge">仅对照 · 不复制结论</span>}
                   </div>
-                  <div style={{ fontSize: 13.5, fontWeight: 560, lineHeight: 1.5 }}>{activeReference.title}</div>
+                  <h2>{activeReference.title}</h2>
                 </div>

                 <details className="dts-ref-acc" open>
                   <summary><span>问题现象与操作步骤</span><FileText size={13}/></summary>
                   <div className="dts-ref-acc-body">
-                    <div className="dts-field-help" style={{ marginBottom: 8 }}>
-                      复现条件：{activeReference.recurrenceCondition || '未单独填写'}
+                    <div className="dts-ref-condition">
+                      <strong>复现条件</strong>{activeReference.recurrenceCondition || '未单独填写'}
                     </div>
                     <SafeHtml html={activeReference.detailDesc} dtsNo={activeReference.id}/>
                   </div>
@@ -957,15 +962,24 @@ export function DtsTransitionWorkspace({ dtsNo, copy, notify, onBack, onAfterSav
           <section className="dts-ws-editor" aria-label="走单编辑" data-mobile-hidden={mobilePane !== 'edit'}>
             <div className="dts-ws-flow-head">
               <div className="dts-ws-flow-route">
-                <span>{config.currentNodeCode} {config.currentNodeName}</span>
+                <div className="dts-flow-node">
+                  <small>当前节点 <code>{config.currentNodeCode}</code></small>
+                  <strong>{config.currentNodeName}</strong>
+                </div>
                 {selectedEvent && (
                   <>
-                    <ArrowRight size={15} style={{ color: 'var(--accent)' }}/>
-                    <span>{selectedEvent.targetNodeNo} {selectedEvent.targetNodeName}</span>
+                    <ArrowRight size={18} aria-hidden="true"/>
+                    <div className="dts-flow-node">
+                      <small>下一节点 <code>{selectedEvent.targetNodeNo}</code></small>
+                      <strong>{selectedEvent.targetNodeName}</strong>
+                    </div>
                   </>
                 )}
               </div>
-              <span className="dts-field-help">{[config.product, config.version].filter(Boolean).join(' ')}</span>
+              <div className="dts-flow-product">
+                <span>{config.product}</span>
+                <code>{config.version}</code>
+              </div>
             </div>

             {!config.canEdit && (
@@ -979,7 +993,9 @@ export function DtsTransitionWorkspace({ dtsNo, copy, notify, onBack, onAfterSav
               <div className="dts-ws-banner" data-tone={draftMeta.conflicts.length || draftMeta.mismatchReason ? 'warn' : 'info'}>
                 <CheckCircle2 size={16}/>
                 <div>
-                  <strong>已恢复草稿：</strong>{draftMeta.source}（{draftMeta.updatedAt}），请逐项核对内容。
+                  <strong>已恢复草稿</strong> · {draftMeta.source}
+                  {draftMeta.updatedAt && <time> · {draftMeta.updatedAt}</time>}
+                  <span>，请逐项核对内容。</span>
                   {draftMeta.mismatchReason && <div>{draftMeta.mismatchReason}</div>}
                   {draftMeta.conflicts.length > 0 && (
                     <div>以下字段与初始值不同，当前显示草稿内容，请核对{draftMeta.conflicts.join('、')}。</div>
@@ -996,8 +1012,13 @@ export function DtsTransitionWorkspace({ dtsNo, copy, notify, onBack, onAfterSav

             <section className="dts-quick">
               <div className="dts-quick-head">
-                <strong>{quickOpen ? '流转信息' : [selectedEvent?.label.replace(/^DTSE\d+\s*·\s*/, ''), values.sHandlers,
-                  values.bIsNoModify === false ? '有代码修改' : values.bIsNoModify === true ? '无需修改代码' : ''].filter(Boolean).join(' · ')}</strong>
+                {quickOpen ? <strong>流转信息</strong> : (
+                  <dl className="dts-quick-summary">
+                    <div><dt>处理方式</dt><dd>{selectedEvent?.label.replace(/^DTSE\d+\s*·\s*/, '') || '未选择'}</dd></div>
+                    {!!values.sHandlers && <div><dt>下一步处理人</dt><dd>{String(values.sHandlers)}</dd></div>}
+                    {typeof values.bIsNoModify === 'boolean' && <div><dt>代码修改情况</dt><dd>{values.bIsNoModify ? '无需修改代码' : '有代码修改'}</dd></div>}
+                  </dl>
+                )}
                 <button type="button" className="dts-copy-btn" aria-expanded={quickOpen}
                   disabled={quickOpen && incomplete && config.canEdit} onClick={() => setQuickOpen(!quickOpen)}>
                   {quickOpen ? config.canEdit ? '完成快填' : '收起' : '调整'}
<<<FRONT_SYNC_PATCH_CHUNK_2_OF_6_END>>>
```

### 3 / 6 · 列表、看板和详情样式

```diff
[FRONT_SYNC_PATCH_CHUNK_3_OF_6]
<<<FRONT_SYNC_PATCH_CHUNK_3_OF_6_START>>>
diff --git a/src/dts/dts.css b/src/dts/dts.css
index 05d47c60bdcb..8a85c79befa2 100644
--- a/src/dts/dts.css
+++ b/src/dts/dts.css
@@ -9,10 +9,11 @@
   border-bottom: 1px solid var(--line);
   position: relative;
   isolation: isolate;
+  scroll-margin-top: calc(var(--topbar) + 8px);
 }
 .dts-row:before {
   position: absolute;
-  inset: 3px -10px;
+  inset: 3px 0;
   border-radius: 12px;
   z-index: -1;
   content: "";
@@ -21,7 +22,7 @@
 .work-list .dts-row:is(:hover, :focus-within):before { background: #f4f3ee; }
 .dts-row > .work-priority { margin-top: 2px; }

-.dts-row-main { min-width: 0; display: grid; gap: 7px; }
+.dts-row-main { min-width: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: 6px; }
 .dts-row-top {
   display: flex;
   align-items: center;
@@ -34,14 +35,18 @@
   display: inline-flex;
   align-items: center;
   gap: 6px;
-  flex-shrink: 0;
+  min-width: 0;
   max-width: 100%;
 }
+.dts-id-group .dts-copy-btn { flex: none; }
 .dts-id-code {
   position: relative;
   font: 500 12.5px/1.4 var(--font-mono);
   color: var(--ink);
-  white-space: nowrap;
+  min-width: 0;
+  max-width: 100%;
+  overflow-wrap: anywhere;
+  user-select: all;
   letter-spacing: .01em;
 }
 .dts-row[data-unread=true] .dts-id-code:before {
@@ -70,6 +75,7 @@

 .dts-badges {
   display: inline-flex;
+  min-width: 0;
   align-items: center;
   gap: 6px;
   flex-wrap: wrap;
@@ -79,18 +85,19 @@
   align-items: center;
   gap: 4px;
   padding: 2px 8px;
-  border-radius: 999px;
-  font-size: 11.5px;
+  border-radius: 5px;
+  font-size: 12px;
   font-weight: 500;
   line-height: 1.5;
-  white-space: nowrap;
+  max-width: 100%;
+  overflow-wrap: anywhere;
   background: #efeee9;
   color: var(--soft);
 }
 .dts-badge[data-tone=danger] { background: #fdece6; color: #b93518; }
 .dts-badge[data-tone=warn] { background: #fdf3dc; color: #9a5b08; }
 .dts-badge[data-tone=ok] { background: #e5f3ec; color: #22664a; }
-.dts-badge[data-tone=accent] { background: #fff0e6; color: #c44314; }
+.dts-badge[data-tone=accent] { background: #eaf0f9; color: #315784; }

 .dts-title-btn {
   display: block;
@@ -110,6 +117,7 @@
   line-height: 1.5;
   letter-spacing: -.01em;
   overflow-wrap: anywhere;
+  text-wrap: pretty;
 }
 .dts-title-btn:hover strong { color: var(--accent); }

@@ -126,7 +134,8 @@
   color: var(--muted);
   display: flex;
   align-items: center;
-  gap: 8px;
+  gap: 4px 16px;
+  overflow-wrap: anywhere;
   flex-wrap: wrap;
   min-width: 0;
   flex: 1 1 200px;
@@ -137,16 +146,17 @@
   align-items: center;
   gap: 6px;
   flex-wrap: wrap;
-  flex-shrink: 0;
+  max-width: 100%;
 }
 .dts-op-btn {
   display: inline-flex;
   align-items: center;
   gap: 5px;
-  height: 30px;
+  min-height: 32px;
   padding: 0 11px;
-  border-radius: 999px;
-  font-size: 12.5px;
+  border-radius: 8px;
+  font-size: 13px;
+  justify-content: center;
   font-weight: 500;
   white-space: nowrap;
   border: 1px solid var(--line);
@@ -158,6 +168,21 @@
 .dts-op-btn.primary:hover:not(:disabled) { background: #373833; border-color: #373833; color: white; }
 .dts-op-btn:disabled { opacity: .5; cursor: not-allowed; background: #f2f1ec; color: var(--muted); }

+@container (width >= 800px) {
+  .work-list .dts-row { padding-block: 13px; }
+  .work-list .dts-row-main {
+    grid-template-columns: minmax(0, 1fr) auto;
+    align-items: center;
+    gap: 5px 22px;
+  }
+  .work-list .dts-row-top { justify-content: flex-start; }
+  .work-list .dts-row-foot { display: contents; }
+  .work-list .dts-row-ops { grid-area: 1 / 2 / 4 / 3; gap: 4px; }
+  .work-list .dts-row-ops .dts-op-btn:last-child { min-width: 96px; margin-left: 4px; }
+  .work-list .dts-title-btn { grid-column: 1; }
+  .work-list .dts-title-btn strong { font-weight: 600; }
+}
+
 /* Board view card adaptation for DTS */
 .work-board .dts-row {
   padding: 13px 14px;
@@ -169,7 +194,14 @@
   gap: 0 8px;
 }
 .work-board .dts-row:hover { border-color: #c7c8c0; }
-.work-board .dts-row-foot { margin-top: 4px; }
+.work-board .dts-row-main { display: contents; }
+.work-board .dts-row-top { display: contents; }
+.work-board .dts-row .dts-id-group { align-self: center; }
+.work-board .dts-row :is(.dts-badges, .dts-title-btn, .dts-row-foot) { grid-column: 1 / -1; margin-top: 9px; }
+.work-board .dts-row-ops { flex: 1 1 100%; gap: 3px; }
+.work-board .dts-row-ops .dts-op-btn { padding-inline: 7px; }
+.work-board .dts-row-ops .work-mark-btn + .dts-op-btn { margin-left: auto; }
+.work-board .dts-id-group .dts-copy-btn { font-size: 0; gap: 0; padding: 4px; }

 /* P1 Wide DTS Detail Drawer */
 .dts-drawer {
@@ -178,7 +210,7 @@
   min-width: 0;
   display: flex;
   flex-direction: column;
-  background: var(--folio);
+  background: #fff;
   border-left: 1px solid var(--line);
   box-shadow: -14px 0 56px #22221c12;
   --pad: clamp(16px, 2.4vw, 32px);
@@ -187,9 +219,14 @@
 }
 .dts-drawer-head {
   padding: 16px var(--pad) 0;
+  display: flex;
+  flex-direction: column;
+  max-height: max(48dvh, 184px);
   border-bottom: 1px solid var(--line);
   flex: none;
 }
+.dts-drawer-summary { min-height: 0; overflow-y: auto; scrollbar-width: thin; }
+.dts-drawer-top, .dts-drawer-tabs { flex: none; }
 .dts-drawer-top {
   display: flex;
   align-items: center;
@@ -203,17 +240,28 @@
   margin: 12px 0 10px;
   color: var(--ink);
   overflow-wrap: anywhere;
+  text-wrap: pretty;
 }
 .dts-drawer-meta {
   display: flex;
   align-items: center;
-  gap: 8px 16px;
+  gap: 6px 10px;
   flex-wrap: wrap;
   font-size: 12.5px;
   color: var(--soft);
   margin-bottom: 10px;
 }
 .dts-drawer-meta span { display: inline-flex; align-items: center; gap: 5px; }
+.dts-drawer-people {
+  display: flex;
+  flex-wrap: wrap;
+  gap: 5px 20px;
+  margin-bottom: 10px;
+  color: var(--muted);
+  font-size: 12.5px;
+}
+.dts-drawer-people strong { color: var(--ink); font-weight: 500; margin-left: 4px; }
+.dts-drawer-people time { margin-left: auto; font-variant-numeric: tabular-nums; }
 .dts-drawer-tabs {
   display: flex;
   gap: 4px 22px;
@@ -230,15 +278,15 @@
   align-items: center;
   gap: 6px;
 }
-.dts-drawer-tabs button[aria-pressed=true] { color: var(--ink); font-weight: 600; }
+.dts-drawer-tabs button[aria-pressed=true] { color: var(--accent); font-weight: 600; }
 .dts-drawer-tabs button[aria-pressed=true]:after {
   content: "";
   position: absolute;
   inset: auto 0 0;
   height: 2px;
-  background: var(--ink);
+  background: var(--accent);
 }
-.dts-drawer-tabs small { font: 430 11.5px var(--font-mono); color: var(--muted); }
+.dts-drawer-tabs small { font: 500 11px/18px var(--font-mono); padding-inline: 5px; border-radius: 5px; background: var(--wash); }
 .dts-drawer-body {
   flex: 1;
   min-height: 0;
@@ -279,7 +327,7 @@
   display: flex;
   align-items: center;
   gap: 8px;
-  font-size: 13.5px;
+  font-size: 15px;
   font-weight: 610;
   color: var(--ink);
   margin: 0 0 10px;
@@ -287,14 +335,15 @@
 .dts-section h3 small { margin-left: auto; font-weight: 400; font-size: 12px; color: var(--muted); }
 .dts-kv-grid {
   display: grid;
-  grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
-  gap: 10px 18px;
-  padding: 13px 15px;
-  background: #f5f4ef;
-  border-radius: 12px;
-  margin-bottom: 18px;
+  grid-template-columns: repeat(2, minmax(0, 1fr));
+  gap: 16px 28px;
+  padding: 16px 18px;
+  background: #f7f7f4;
+  border: 1px solid var(--line);
+  border-radius: 10px;
+  margin-bottom: 24px;
 }
-.dts-kv-grid dt { font-size: 11.5px; color: var(--muted); margin-bottom: 2px; }
+.dts-kv-grid dt { font-size: 12px; color: var(--soft); margin-bottom: 4px; }
 .dts-kv-grid dd { font-size: 13.5px; color: var(--ink); }

 .dts-richtext {
@@ -305,9 +354,12 @@
 }
 .dts-richtext p { margin: 0 0 8px; }
 .dts-richtext p:last-child { margin-bottom: 0; }
-.dts-richtext a { color: var(--accent); text-decoration: underline; word-break: break-all; }
+.dts-richtext a { display: inline; color: var(--accent); text-decoration: underline; text-underline-offset: 3px; overflow-wrap: anywhere; }
+.dts-richtext pre, .dts-rt-editable pre { white-space: pre-wrap; overflow-wrap: anywhere; }
+.dts-richtext :is(ul,ol) { padding-left: 1.5em; list-style: revert; }
 .dts-richtext table { width: 100%; border-collapse: collapse; margin: 12px 0; font-size: 13px; display: block; overflow-x: auto; }
 .dts-richtext th, .dts-richtext td { border: 1px solid var(--line); padding: 7px 10px; text-align: left; }
+.dts-richtext :is(th, td), .dts-rt-editable :is(th, td) { min-width: 6em; }
 .dts-richtext th { background: #f3f2ed; font-weight: 580; }
 .dts-richtext img { max-width: 100%; height: auto; border-radius: 8px; border: 1px solid var(--line); margin: 8px 0; display: block; }
 .dts-richtext pre, .dts-richtext code { font: 430 12.5px var(--font-mono); }
<<<FRONT_SYNC_PATCH_CHUNK_3_OF_6_END>>>
```

### 4 / 6 · 工作区与快填布局

```diff
[FRONT_SYNC_PATCH_CHUNK_4_OF_6]
<<<FRONT_SYNC_PATCH_CHUNK_4_OF_6_START>>>
@@ -399,7 +451,14 @@
   font-size: 13px;
   flex-wrap: wrap;
 }
-.dts-file-row-info { min-width: 0; flex: 1 1 200px; display: grid; gap: 2px; }
+.dts-file-row-info {
+  flex: 1 1 200px;
+  display: grid;
+  grid-template-columns: minmax(0, 1fr);
+  min-width: 0;
+  gap: 3px;
+  overflow-wrap: anywhere;
+}
 .dts-file-row-info small { color: var(--muted); font-size: 12px; }

 /* P2 Full-Screen Dual-Pane Transition Workspace */
@@ -407,7 +466,7 @@
 .dts-ws {
   --ink: #191a18;
   --soft: #5c5e58;
-  --muted: #6f716b;
+  --muted: #686a64;
   --line: #e4e3dc;
   --wash: #f3f2ec;
   --accent: #c14313;
@@ -415,9 +474,13 @@
   flex-direction: column;
   height: calc(100dvh - var(--topbar, 56px));
   min-height: 420px;
-  background: var(--folio);
+  background: white;
   color: var(--ink);
+  font: 420 14px/1.55 var(--font-ui);
+  overflow-wrap: anywhere;
 }
+.dts-ws :is(button, summary, a):focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
+.dts-ws :is(svg, .req) { flex: none; }
 .dts-ws-bar {
   flex: none;
   display: flex;
@@ -425,9 +488,9 @@
   justify-content: space-between;
   gap: 10px 16px;
   flex-wrap: wrap;
-  padding: 11px 20px;
+  padding: 12px 22px;
   border-bottom: 1px solid var(--line);
-  background: #fbfaf7;
+  background: #fff;
 }
 .dts-ws-bar-left, .dts-ws-bar-right {
   display: flex;
@@ -446,6 +509,17 @@
   border-radius: 8px;
 }
 .dts-ws-back:hover { background: #ecebe4; color: var(--ink); }
+.dts-ws-bar .dts-id-code { padding-left: 16px; border-left: 1px solid var(--line); font-size: 13px; }
+.dts-ws-bar-right .dts-op-btn { min-height: 34px; gap: 7px; font-weight: 520; }
+.dts-ws-bar-right .dts-focus-toggle { color: var(--soft); border-color: transparent; }
+.dts-ws-bar-right .primary { padding-inline: 16px; }
+.dts-ws-bar-left .dts-badge:is([data-tone=ok], [data-tone=warn]):before {
+  content: "";
+  width: 6px;
+  height: 6px;
+  background: currentColor;
+  border-radius: 50%;
+}
 .dts-ws-mobile-tabs { display: none; padding: 8px 16px; border-bottom: 1px solid var(--line); background: #fbfaf7; }

 .dts-ws-split {
@@ -455,32 +529,47 @@
   overflow: hidden;
 }
 .dts-ws-ref {
-  min-width: 260px;
+  min-width: min(328px, 38%);
   max-width: 55%;
   overflow: auto;
-  padding: 18px 20px 32px;
-  border-right: 1px solid var(--line);
-  background: #f7f6f1;
-}
+  padding: 20px clamp(14px, 1.45vw, 24px) 40px;
+  background: #f7f7f4;
+  scrollbar-width: thin;
+}
+.dts-ws-ref > .dts-seg { width: 100%; margin-bottom: 20px; background: #eaeae5; }
+.dts-ws-ref > .dts-seg button { flex: 1; font-size: 13px; padding: 7px 4px; }
+.dts-ref-heading { margin-bottom: 18px; }
+.dts-ref-heading .dts-id-code { color: var(--soft); }
+.dts-ref-heading h2 { font: 620 16px/1.6 var(--font-ui); margin-top: 8px; }
+.dts-ref-condition { color: var(--soft); font-size: 13px; line-height: 1.7; margin-bottom: 12px; }
+.dts-ref-condition strong { color: var(--ink); display: block; font-size: 12px; font-weight: 600; margin-bottom: 2px; }
 .dts-ws-divider {
-  width: 6px;
+  position: relative;
+  width: 7px;
   cursor: col-resize;
-  background: transparent;
+  background: linear-gradient(to right, #f7f7f4 3px, var(--line) 3px 4px, #fff 4px);
   flex: none;
-  transition: background .15s;
 }
-.dts-ws-divider:hover { background: #e1dfd6; }
+.dts-ws-divider:after {
+  content: "";
+  position: absolute;
+  inset: calc(50% - 21px) 2px;
+  background: #c5c5bd;
+  border-radius: 3px;
+}
+.dts-ws-divider:hover:after { background: var(--accent); }
 .dts-ws-editor {
   flex: 1;
   min-width: 0;
   overflow: auto;
-  padding: 18px clamp(16px, 2.8vw, 36px) 48px;
-  background: #fffefa;
+  padding: 22px clamp(18px, 2.2vw, 40px) 64px;
+  background: white;
   container-type: inline-size;
+  scrollbar-width: thin;
 }

 .dts-ws-flow-head {
-  margin-bottom: 12px;
+  margin-bottom: 16px;
   display: flex;
   align-items: center;
   justify-content: space-between;
@@ -490,11 +579,40 @@
 .dts-ws-flow-route {
   display: flex;
   align-items: center;
-  gap: 8px;
-  font-size: 14px;
-  font-weight: 600;
+  gap: 16px;
+  min-width: 0;
+}
+.dts-ws-flow-route > svg { color: var(--accent); }
+.dts-flow-node { display: grid; gap: 2px; min-width: 0; }
+.dts-flow-node small {
+  display: flex;
   flex-wrap: wrap;
+  align-items: baseline;
+  gap: 0 6px;
+  color: var(--muted);
+  font-size: 12px;
 }
+.dts-flow-node code { font: 450 12px var(--font-mono); }
+.dts-flow-node strong { font-size: 17px; font-weight: 620; }
+.dts-flow-product {
+  display: grid;
+  gap: 2px;
+  text-align: right;
+  min-width: 0;
+  max-width: 100%;
+  font-size: 13px;
+  color: var(--soft);
+}
+.dts-flow-product code { font: 430 12px var(--font-mono); color: var(--muted); }
+.dts-ws-banner > svg { margin-top: 2px; }
+.dts-ws-banner time { display: inline-block; font-variant-numeric: tabular-nums; }
+.dts-ws-banner[data-tone=info] {
+  padding: 0;
+  color: var(--soft);
+  font-size: 12.5px;
+  gap: 7px;
+}
+.dts-ws-banner[data-tone=info] :is(svg, strong) { color: #22664a; }
 .dts-ws-banner {
   padding: 11px 14px;
   border-radius: 11px;
@@ -505,16 +623,28 @@
   align-items: flex-start;
   gap: 9px;
 }
-.dts-ws-banner[data-tone=info] { background: #f2f1eb; color: var(--ink); border: 1px solid var(--line); }
 .dts-ws-banner[data-tone=warn] { background: #fdf4df; color: #7a4906; border: 1px solid #f0d79c; }
 .dts-ws-banner[data-tone=error] { background: #fdece6; color: #9c2b12; border: 1px solid #f2c0b2; }
 .dts-ws-banner[data-tone=ok] { background: #e8f5ee; color: #1e5c41; border: 1px solid #badec9; }

 .dts-quick {
-  padding: 10px 14px;
-  background: #f6f5f0;
+  padding: 13px 16px;
+  background: #f9f9f7;
+  border: 1px solid var(--line);
   border-radius: 10px;
 }
+.dts-quick-summary {
+  flex: 1;
+  display: flex;
+  flex-wrap: wrap;
+  gap: 10px 18px;
+  min-width: 0;
+}
+.dts-quick-summary > div { flex: 1 1 max-content; min-width: min(100%, 140px); max-width: 100%; }
+.dts-quick-summary dt { color: var(--muted); font-size: 12px; }
+.dts-quick-summary dd { margin: 3px 0 0; color: var(--ink); font-size: 13.5px; font-weight: 520; }
+.dts-quick-head .dts-copy-btn { color: var(--accent); font-size: 13px; font-weight: 550; }
+.dts-quick-head .dts-copy-btn:disabled { color: var(--muted); cursor: not-allowed; }
 .dts-quick-head, .dts-write-head, .dts-template-picker, .dts-write-tabs {
   display: flex;
   align-items: center;
@@ -524,18 +654,36 @@
   font-size: 13px;
   min-width: 0;
 }
-.dts-quick-head strong { font-weight: 550; overflow-wrap: anywhere; }
+.dts-quick-head strong { font-weight: 600; font-size: 14px; }
 .dts-quick-grid {
-  display: grid;
-  grid-template-columns: repeat(3, minmax(0, 1fr));
-  gap: 14px;
+  display: flex;
+  flex-wrap: wrap;
+  gap: 16px;
   align-items: start;
   margin: 12px 0 5px;
 }
+.dts-quick-grid > .dts-field {
+  /* Short fields share a row. A long label or choice can take the whole line. */
+  flex: 1 1 max-content;
+  min-width: min(100%, max(196px, (100% - 32px) / 3));
+  max-width: 100%;
+}
 .dts-quick-grid summary { cursor: pointer; }
+.dts-quick-grid .dts-field:is([data-control=cascade], [data-control=multiline], [data-control=richtext], [data-control=attachment]) {
+  flex-basis: 100%;
+}
 .dts-quick .dts-radio-pill { font-size: 12px; padding: 6px 7px; }
 .dts-quick .dts-radio-group { gap: 5px; }
-.dts-write-head { margin: 20px 0; border-bottom: 1px solid var(--line); }
+.dts-write-head {
+  position: sticky;
+  top: -22px;
+  z-index: 2;
+  margin: 14px 0 20px;
+  padding-top: 6px;
+  border-bottom: 1px solid var(--line);
+  background: white;
+}
+.dts-write-head:has(.dts-modal-backdrop) { z-index: 50; }
 .dts-write-tabs { gap: 22px; }
 .dts-write-tabs button {
   display: inline-flex;
<<<FRONT_SYNC_PATCH_CHUNK_4_OF_6_END>>>
```

### 5 / 6 · 字段、单选与级联样式

```diff
[FRONT_SYNC_PATCH_CHUNK_5_OF_6]
<<<FRONT_SYNC_PATCH_CHUNK_5_OF_6_START>>>
@@ -547,12 +695,25 @@
   border-bottom: 2px solid transparent;
 }
 .dts-write-tabs button[aria-pressed=true] { border-color: var(--accent); color: var(--ink); font-weight: 650; }
-.dts-write-tabs small { font-size: 11px; font-weight: 400; }
+.dts-write-tabs small { color: var(--muted); font-size: 12px; font-weight: 430; }
+.dts-write-tabs .dts-field-err { color: #b93518; }
 .dts-template-picker { justify-content: flex-start; gap: 6px; }
 .dts-template-picker .dts-select { width: auto; max-width: 100%; flex: 1 1 154px; padding: 6px 8px; font-size: 13px; }
 .dts-write-head > .dts-template-picker { padding-bottom: 8px; width: min(100%, 260px); }
-.dts-write-fields:not([hidden]) { display: grid; gap: 24px; }
-.dts-write-fields .dts-field-label { font-size: 14px; }
+.dts-write-fields:not([hidden]) { display: grid; grid-template-columns: minmax(0, 1fr); gap: 20px; }
+.dts-write-fields .dts-field { scroll-margin-block: 100px 24px; }
+.dts-write-fields .dts-field-label { font-size: 14.5px; font-weight: 610; }
+.dts-write-fields .dts-field:has(.dts-radio-group) { border-top: 1px solid var(--line); padding-top: 16px; }
+@container (width >= 635px) {
+  .dts-write-fields .dts-field:has(.dts-radio-group) {
+    display: flex;
+    flex-wrap: wrap;
+    align-items: center;
+    gap: 8px 16px;
+  }
+  .dts-write-fields .dts-field:has(.dts-radio-group) .dts-field-head { flex: 1 0 min(100%, 300px); }
+  .dts-write-fields .dts-field:has(.dts-radio-group) > p { flex-basis: 100%; }
+}
 .dts-ws-editor .dts-rt-editable { overflow-wrap: anywhere; }
 .dts-ws-editor .dts-rt-editable table { border-collapse: collapse; }
 .dts-ws-editor .dts-rt-editable :is(td, th) { border: 1px solid var(--line); padding: 4px 8px; }
@@ -564,17 +725,22 @@
   .dts-ws-split[data-focused=true] .dts-ws-editor { padding-inline: max(28px, (100% - 880px) / 2); }
 }
 @container (width < 620px) {
-  .dts-quick-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
-  .dts-write-head { flex-direction: column-reverse; align-items: flex-start; gap: 0; }
+  .dts-write-head { position: static; flex-direction: column-reverse; align-items: flex-start; gap: 0; }
+  .dts-write-head > .dts-template-picker { width: 100%; }
+  .dts-flow-product { display: flex; gap: 8px; text-align: left; flex-wrap: wrap; align-items: baseline; }
+  .dts-quick-summary { display: grid; grid-template-columns: minmax(0, 1fr); gap: 5px; }
+  .dts-quick-summary > div { display: grid; grid-template-columns: 84px minmax(0, 1fr); align-items: baseline; }
+  .dts-quick-summary dd { margin: 0; }
+  .dts-quick-head { align-items: start; }
 }
 @container (width < 450px) {
-  .dts-quick-grid { grid-template-columns: minmax(0, 1fr); }
+  .dts-quick-grid > .dts-field { flex-basis: 100%; }
   .dts-write-tabs { gap: 12px; }
   .dts-write-tabs button { align-items: flex-start; flex-direction: column; gap: 2px; }
   .dts-template-picker .dts-select { flex-basis: 126px; }
 }

-.dts-field { display: grid; gap: 6px; min-width: 0; }
+.dts-field { display: grid; grid-template-columns: minmax(0, 1fr); gap: 7px; min-width: 0; }
 .dts-field-head {
   display: flex;
   align-items: center;
@@ -583,16 +749,21 @@
   flex-wrap: wrap;
 }
 .dts-field-label {
-  display: inline-flex;
-  align-items: center;
-  gap: 6px;
+  min-width: 0;
+  max-width: 100%;
+  overflow-wrap: anywhere;
+  text-wrap: pretty;
   font-size: 13px;
   font-weight: 560;
   color: var(--ink);
 }
-.dts-field-label .req { color: #c44314; }
+.dts-field-label .req { color: #c44314; margin-left: 5px; }
 .dts-field-label code { font: 430 11.5px var(--font-mono); color: var(--muted); font-weight: 400; }
-.dts-field-tools { display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap; }
+.dts-field-tools { display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap; min-width: 0; }
+.dts-field-tools:empty { display: none; }
+.dts-field-tools .dts-copy-btn { color: var(--soft); font-size: 12px; }
+.dts-field-tools .dts-copy-btn:disabled { color: var(--muted); cursor: not-allowed; }
+.dts-field:has(> .dts-field-err) :is(.dts-input, .dts-rt-editor, .dts-search-select-trigger, .dts-select, .dts-textarea) { border-color: #cb5836; }
 .dts-field-help { font-size: 12px; color: var(--muted); line-height: 1.55; }
 .dts-field-err { font-size: 12px; color: #b93518; font-weight: 500; }

@@ -607,11 +778,19 @@
   color: var(--ink);
 }
 .dts-textarea { resize: vertical; min-height: 92px; }
-.dts-input:focus, .dts-select:focus, .dts-textarea:focus { outline: 1.5px solid #e86639; border-color: #e86639; }
+.dts-input, .dts-select { height: 38px; padding-block: 6px; }
+.dts-input:focus, .dts-select:focus, .dts-textarea:focus, .dts-rt-editor:focus-within {
+  outline: none;
+  border-color: #d66b3c;
+  box-shadow: 0 0 0 3px #e8663918;
+}

-.dts-radio-group { display: flex; gap: 10px; flex-wrap: wrap; }
+.dts-radio-group { display: flex; gap: 10px; flex-wrap: wrap; min-width: 0; max-width: 100%; }
 .dts-radio-pill {
   display: inline-flex;
+  max-width: 100%;
+  overflow-wrap: anywhere;
+  text-wrap: pretty;
   align-items: center;
   gap: 6px;
   padding: 6px 12px;
@@ -621,29 +800,32 @@
   font-size: 13px;
   cursor: pointer;
 }
-.dts-radio-pill[data-active=true] { border-color: var(--ink); background: #f2f1ec; font-weight: 560; }
+.dts-radio-pill input { flex: none; accent-color: var(--accent); }
+.dts-radio-pill[data-active=true] { border-color: #e5a58a; background: #fff6ef; color: #993712; font-weight: 560; }

-.dts-cascade-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 10px; }
-.dts-cascade-level { display: grid; gap: 4px; }
-.dts-cascade-level small { font-size: 11.5px; color: var(--muted); }
+.dts-cascade-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 186px), 1fr)); gap: 10px; align-items: start; }
+.dts-cascade-level { display: grid; grid-template-columns: minmax(0, 1fr); gap: 4px; }
+@supports (grid-template-rows: subgrid) {
+  .dts-cascade-level { grid-row: span 2; grid-template-rows: subgrid; align-self: stretch; align-items: start; }
+}
+.dts-cascade-level small { font-size: 12px; color: var(--soft); }
 .dts-cascader { display: grid; gap: 8px; min-width: 0; }
 .dts-cascader-path {
   font-size: 12px;
   color: var(--muted);
-  overflow: hidden;
-  text-overflow: ellipsis;
-  white-space: nowrap;
+  overflow-wrap: anywhere;
+  word-spacing: 3px;
 }

 .dts-search-select { position: relative; min-width: 0; }
 .dts-search-select-trigger {
   width: 100%;
   min-width: 0;
-  height: 38px;
+  min-height: 38px;
   display: flex;
   align-items: center;
   gap: 7px;
-  padding: 0 10px;
+  padding: 8px 10px;
   border: 1px solid #d9d8d0;
   border-radius: 9px;
   background: white;
@@ -654,9 +836,7 @@
 .dts-search-select-trigger > span:first-child {
   flex: 1;
   min-width: 0;
-  overflow: hidden;
-  text-overflow: ellipsis;
-  white-space: nowrap;
+  overflow-wrap: anywhere;
 }
 .dts-search-select-trigger > span[role=button] {
   display: inline-flex;
@@ -675,9 +855,9 @@
 .dts-search-select-popover {
   position: absolute;
   z-index: 30;
-  inset: 40px 0 auto;
-  min-width: min(100%, 260px);
-  max-height: 300px;
+  inset: calc(100% + 4px) 0 auto;
+  max-height: min(300px, 42dvh);
+  grid-template-columns: minmax(0, 1fr);
   display: grid;
   grid-template-rows: auto minmax(0, 1fr);
   overflow: hidden;
<<<FRONT_SYNC_PATCH_CHUNK_5_OF_6_END>>>
```

### 6 / 6 · 下拉面板、核对弹窗与窄屏适配

```diff
[FRONT_SYNC_PATCH_CHUNK_6_OF_6]
<<<FRONT_SYNC_PATCH_CHUNK_6_OF_6_START>>>
@@ -686,6 +866,19 @@
   background: white;
   box-shadow: 0 12px 34px #22221c18;
 }
+/* Keep the menu attached to its own trigger in a scrolling form. */
+@supports (anchor-scope: --dts-trigger) and (position-try-fallbacks: flip-block) {
+  .dts-search-select { anchor-scope: --dts-trigger; }
+  .dts-search-select-trigger { anchor-name: --dts-trigger; }
+  .dts-search-select-popover {
+    position: fixed;
+    position-anchor: --dts-trigger;
+    inset: calc(anchor(bottom) + 4px) auto auto anchor(left);
+    width: anchor-size(width);
+    position-try-fallbacks: flip-block;
+    position-visibility: anchors-visible;
+  }
+}
 .dts-search-select-search {
   display: flex;
   align-items: center;
@@ -703,7 +896,7 @@
   color: var(--ink);
   background: transparent;
 }
-.dts-search-select-list { overflow: auto; padding: 5px; }
+.dts-search-select-list { overflow: auto; overscroll-behavior: contain; padding: 5px; scrollbar-width: thin; }
 .dts-search-select-list > button {
   width: 100%;
   min-width: 0;
@@ -719,11 +912,11 @@
 }
 .dts-search-select-list > button > span {
   min-width: 0;
-  overflow: hidden;
-  text-overflow: ellipsis;
-  white-space: nowrap;
+  overflow-wrap: anywhere;
+  text-wrap: pretty;
 }
 .dts-search-select-list > button[data-active=true] { background: #f3f1ea; }
+.dts-search-select-list > button[aria-selected=true] { color: #a23c15; background: #fff3eb; font-weight: 550; }
 .dts-search-select-list > button > svg { flex: none; color: var(--accent); }
 .dts-search-select-status {
   display: flex;
@@ -743,7 +936,7 @@
 }
 .dts-search-select-error { color: #b93518; }

-.dts-handler-box { display: grid; gap: 8px; }
+.dts-handler-box { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; }
 .dts-handler-suggestions {
   display: flex;
   gap: 6px;
@@ -774,19 +967,19 @@
   justify-content: space-between;
   gap: 8px;
   flex-wrap: wrap;
-  padding: 6px 10px;
-  border-bottom: 1px solid var(--line);
-  background: #f8f7f3;
+  padding: 5px 11px;
+  border-bottom: 1px solid #eeede9;
+  background: #fafaf8;
   font-size: 12px;
   color: var(--muted);
 }
 .dts-rt-editable {
-  min-height: 116px;
+  min-height: 96px;
   max-height: 360px;
   overflow: auto;
   padding: 10px 12px;
-  font-size: 13.5px;
-  line-height: 1.7;
+  font-size: 14px;
+  line-height: 1.75;
   outline: none;
 }
 .dts-rt-editable:empty:before {
@@ -804,8 +997,8 @@
   overflow: hidden;
 }
 .dts-ref-acc summary {
-  padding: 10px 12px;
-  font-size: 13px;
+  padding: 12px 14px;
+  font-size: 13.5px;
   font-weight: 580;
   cursor: pointer;
   display: flex;
@@ -815,7 +1008,23 @@
   list-style: none;
 }
 .dts-ref-acc summary::-webkit-details-marker { display: none; }
-.dts-ref-acc-body { padding: 0 12px 12px; border-top: 1px solid var(--line); padding-top: 10px; }
+.dts-ref-acc summary:before {
+  content: "";
+  width: 7px;
+  height: 7px;
+  flex: none;
+  margin-right: 3px;
+  border: solid var(--soft);
+  border-width: 0 1.5px 1.5px 0;
+  transform: rotate(-45deg);
+}
+.dts-ref-acc[open] summary:before { transform: translateY(-2px) rotate(45deg); }
+.dts-ref-acc summary > span { margin-right: auto; }
+.dts-ref-acc summary > svg { color: var(--muted); }
+.dts-ref-acc-body { padding: 13px 14px; border-top: 1px solid var(--line); }
+.dts-ref-acc .dts-richtext { font-size: 13.5px; }
+.dts-ref-acc .dts-richtext p { margin-bottom: 12px; }
+.dts-ref-acc .dts-richtext p:last-child { margin-bottom: 0; }

 .dts-modal-backdrop {
   position: fixed;
@@ -823,10 +1032,13 @@
   z-index: 60;
   background: #1c1d1a40;
   display: grid;
+  grid-template-columns: minmax(0, 1fr);
+  grid-template-rows: minmax(0, 1fr);
   place-items: center;
   padding: 16px;
 }
 .dts-modal {
+  min-width: 0;
   width: min(680px, 100%);
   max-height: 88dvh;
   display: flex;
@@ -846,13 +1058,16 @@
   border-bottom: 1px solid var(--line);
 }
 .dts-modal-foot { border-bottom: none; border-top: 1px solid var(--line); justify-content: flex-end; flex-wrap: wrap; }
-.dts-modal-body { overflow: auto; padding: 16px 20px; display: grid; gap: 14px; font-size: 13.5px; }
+.dts-modal-body { overflow: auto; padding: 16px 20px; display: grid; grid-template-columns: minmax(0, 1fr); gap: 14px; font-size: 13.5px; }

 .dts-confirm { width: min(800px, 100%); min-width: 0; overflow-wrap: anywhere; }
 .dts-confirm .dts-modal-head { flex-wrap: wrap; }
 .dts-confirm .dts-modal-head strong, .dts-confirm .dts-modal-foot > span { margin-right: auto; }
 .dts-confirm .dts-modal-body { grid-template-columns: minmax(0, 1fr); gap: 20px; }
 .dts-confirm .dts-kv-grid { margin: 0; grid-template-columns: repeat(auto-fit, minmax(min(100%, 180px), 1fr)); }
+@media (min-width: 800px) {
+  .dts-confirm .dts-kv-grid { grid-template-columns: 1.4fr 1fr 1fr; }
+}
 .dts-confirm h3 { font-size: 15px; font-weight: 620; margin-bottom: 4px; }
 .dts-confirm-fields > div {
   display: grid;
@@ -863,6 +1078,7 @@
   border-bottom: 1px solid var(--line);
 }
 .dts-confirm-fields dt { color: var(--soft); font-size: 13px; }
+.dts-confirm-fields :is(dt,dd) { min-width: 0; overflow-wrap: anywhere; }
 .dts-confirm-fields small { display: block; color: var(--muted); font-size: 12px; }
 .dts-confirm-fields :is(ul, ol) { padding-left: 1.6em; list-style: revert; }
 .dts-confirm-fields pre { white-space: pre-wrap; }
@@ -875,17 +1091,66 @@
   .dts-confirm .dts-modal-foot { padding: 10px; gap: 6px; }
 }

+@media (min-width: 961px) and (max-width: 1199px) {
+  .dts-ws-bar { padding: 8px 14px; gap: 8px; }
+  .dts-ws-bar-left, .dts-ws-bar-right { gap: 5px; }
+  .dts-ws-bar-right .dts-op-btn { padding-inline: 8px; gap: 4px; font-size: 12px; }
+  .dts-ws-bar-left .dts-copy-btn { font-size: 0; gap: 0; }
+  .dts-ws-bar .dts-id-code { padding-left: 8px; }
+  .dts-ws-bar-right { margin-left: auto; }
+}
+
 @media (max-width: 960px) {
   .dts-ws .dts-focus-toggle { display: none; }
   .dts-ws-bar { padding: 8px 12px; gap: 7px; }
   .dts-ws-bar-left, .dts-ws-bar-right { gap: 6px; }
   .dts-ws-mobile-tabs { display: block; }
   .dts-ws-divider { display: none; }
-  .dts-ws-split { display: block; overflow: auto; }
+  .dts-ws-split { display: block; }
+  .dts-ws-split > :is(.dts-ws-editor, .dts-ws-ref) { height: 100%; }
   .dts-ws-ref { max-width: none; width: 100% !important; min-width: 0; border-right: none; border-bottom: 1px solid var(--line); }
   .dts-ws-ref[data-mobile-hidden=true], .dts-ws-editor[data-mobile-hidden=true] { display: none; }
 }

+@media (max-width: 620px) {
+  .dts-ws-bar-left, .dts-ws-bar-right { width: 100%; gap: 6px; }
+  .dts-ws-bar-right .dts-op-btn { flex: 1 1 auto; padding: 0 6px; gap: 4px; font-size: 12px; }
+  .dts-ws-bar .dts-id-code { padding-left: 9px; }
+  .dts-ws-bar-left .dts-badge { font-size: 11.5px; }
+  .dts-ws-mobile-tabs { padding: 7px 12px; }
+  .dts-ws-mobile-tabs .dts-seg { width: 100%; }
+  .dts-ws-mobile-tabs .dts-seg button { flex: 1; }
+  .dts-ws-editor { padding: 16px 14px 50px; }
+  .dts-flow-node strong { font-size: 15px; }
+  .dts-ws-flow-route { gap: 10px; }
+  .dts-ws-flow-head { margin-bottom: 12px; gap: 7px; }
+  .dts-quick { padding: 12px; }
+  .dts-drawer-head { padding-top: 10px; }
+  .dts-drawer-head h2 { font-size: 16px; margin-block: 8px; }
+  .dts-drawer-top { gap: 3px; }
+  .dts-drawer-top .dts-badge { order: 1; }
+  .dts-drawer-people time { margin-left: 0; }
+  .dts-drawer-tabs { gap: 12px; justify-content: space-between; }
+  .dts-drawer-tabs button { font-size: 12px; gap: 3px; flex: none; }
+  .dts-drawer-tabs small { padding-inline: 2px; background: transparent; }
+  .dts-drawer-body { padding-top: 14px; }
+  .dts-drawer-body .dts-kv-grid { padding: 12px; gap: 10px; }
+  .dts-drawer-body .dts-kv-grid > div:is(:first-child, :last-child) { grid-column: 1 / -1; }
+  .dts-drawer-foot { gap: 6px; }
+  .dts-modal-backdrop { padding: 8px; }
+  .dts-modal-head, .dts-modal-body, .dts-modal-foot { padding: 12px; }
+  .dts-modal-head { flex-wrap: wrap; }
+  .dts-rt-toolbar > div { flex-wrap: wrap; }
+}
+
+@media (max-width: 380px) {
+  .dts-drawer-tabs { flex-wrap: wrap; justify-content: flex-start; gap: 0 12px; }
+  .dts-drawer-tabs button { height: 32px; }
+  .dts-drawer-top .dts-copy-btn { font-size: 0; gap: 0; padding-inline: 2px; }
+  .dts-ws-bar-right .dts-op-btn { padding-inline: 4px; }
+  .dts-ws-bar-right .dts-op-btn > svg { display: none; }
+}
+
 @container (width < 535px) {
   .dts-row { grid-template-columns: 26px minmax(0, 1fr); gap: 0 8px; }
   .dts-row-ops { width: 100%; justify-content: flex-start; }
<<<FRONT_SYNC_PATCH_CHUNK_6_OF_6_END>>>
```
