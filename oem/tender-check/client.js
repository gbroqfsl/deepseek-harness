/**
 * Tender check plugin (browser half).
 *
 * Hand-written in the Web client's module-factory format so the plugin needs no build step:
 * the Host serves this file as-is. It contributes
 *  - the `tender_review` tool card (live progress while running, report summary when done), and
 *  - a right-sidebar tab with the full, filterable, exportable report.
 */
window.__ModuleLoader__.load({
  id: '@bidflow/dsh-tender-check',
  factory(require) {
    const React = require('react')
    const { Button } = require('@deepseek-ai/dsh-client-ui-primitives')
    const { createSnapshotStore } = require('@deepseek-ai/dsh-client-store')
    const h = React.createElement
    const { useEffect, useMemo, useState } = React

    const ID = '@bidflow/dsh-tender-check'
    const NS = 'bidflowTenderCheck'
    const TAB_KIND = 'bidflow-tender-report'
    const CHANNEL = '/bidflow-tender-check'
    const TOOL = 'tender_review'
    const POLL_MS = 2000

    const zh = {
      title: '招标文件体检',
      reportTitle: '体检报告',
      guide: '查看招标文件体检的完整问题清单，可筛选和导出。',
      preparing: '准备体检招标文件…',
      reading: '正在读取文件并分段…',
      reviewing: '正在审查：已完成 {done}/{total} 次调用，已发现 {issues} 处问题',
      reviewingFailed: '（{failed} 次失败）',
      elapsed: '已用时 {time}',
      waitHint: '完整招标文件通常需要 2 到 10 分钟，可以先做别的事。',
      failed: '招标文件体检失败',
      openReport: '查看完整报告',
      export: '导出 Markdown',
      copy: '复制报告',
      copied: '已复制',
      meta: '{chars} 字 · {segments} 段 · 用时 {time}',
      total: '问题总数',
      high: '高',
      medium: '中',
      low: '低',
      highFull: '高风险',
      mediumFull: '中风险',
      lowFull: '低风险',
      compliance: '法规审查',
      rules: '机构规则',
      all: '全部',
      topIssues: '重点问题',
      more: '还有 {count} 个问题，在完整报告中查看',
      noIssues: '没有发现问题。',
      noIssuesFiltered: '当前筛选条件下没有问题。',
      location: '位置',
      original: '原文',
      regulation: '法规依据',
      suggestion: '修改建议',
      suggested: '建议改为',
      rule: '规则',
      coverage: '审查覆盖',
      segmentOk: '第 {index} 段已审查',
      segmentPartial: '第 {index} 段部分失败',
      segmentFailed: '第 {index} 段审查失败',
      basis: '法规命中 {regulations} 条 · 启用规则 {rules} 条',
      empty: '这个会话还没有体检报告。上传一份招标文件，让助手做体检。',
      pick: '选择报告',
      unreadable: '体检已完成，但报告数据无法显示。',
      minutes: '{m} 分 {s} 秒',
      seconds: '{s} 秒',
    }
    const en = {
      title: 'Tender check',
      reportTitle: 'Check report',
      guide: 'Read the full tender check findings; filter and export them.',
      preparing: 'Preparing the tender check…',
      reading: 'Reading and splitting the file…',
      reviewing: 'Reviewing: {done}/{total} calls done, {issues} findings so far',
      reviewingFailed: ' ({failed} failed)',
      elapsed: '{time} elapsed',
      waitHint: 'A full tender document usually takes 2 to 10 minutes.',
      failed: 'Tender check failed',
      openReport: 'Open full report',
      export: 'Export Markdown',
      copy: 'Copy report',
      copied: 'Copied',
      meta: '{chars} chars · {segments} segments · {time}',
      total: 'Findings',
      high: 'High',
      medium: 'Med',
      low: 'Low',
      highFull: 'High risk',
      mediumFull: 'Medium risk',
      lowFull: 'Low risk',
      compliance: 'Statutory review',
      rules: 'Agency rules',
      all: 'All',
      topIssues: 'Key findings',
      more: '{count} more findings in the full report',
      noIssues: 'No findings.',
      noIssuesFiltered: 'No findings match the current filter.',
      location: 'Location',
      original: 'Original text',
      regulation: 'Legal basis',
      suggestion: 'Suggested fix',
      suggested: 'Suggested wording',
      rule: 'Rule',
      coverage: 'Coverage',
      segmentOk: 'Segment {index} reviewed',
      segmentPartial: 'Segment {index} partly failed',
      segmentFailed: 'Segment {index} failed',
      basis: '{regulations} statute articles matched · {rules} rules enabled',
      empty: 'No tender check report in this session yet. Upload a tender document and ask for a check.',
      pick: 'Select report',
      unreadable: 'The check finished, but its report cannot be displayed.',
      minutes: '{m} min {s} s',
      seconds: '{s} s',
    }

    const CSS = `
.btc-card{margin:6px 0;padding:14px 16px;border-radius:12px;background:var(--dsw-alias-card-fill);border:0.5px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-primary);font-size:13px;line-height:20px;max-width:720px}
.btc-head{display:flex;align-items:center;gap:8px}
.btc-head-title{font-size:14px;line-height:22px;font-weight:600;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.btc-icon{flex:none;color:var(--dsw-alias-label-secondary)}
.btc-sub{margin-top:2px;color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px;overflow-wrap:anywhere}
.btc-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;margin-top:12px}
.btc-stat{padding:8px 10px;border-radius:8px;background:var(--dsw-alias-bg-layer-1)}
.btc-stat-value{font-size:20px;line-height:26px;font-weight:600;font-variant-numeric:tabular-nums}
.btc-stat-label{font-size:12px;line-height:16px;color:var(--dsw-alias-label-tertiary)}
.btc-stat[data-level=high] .btc-stat-value{color:var(--dsw-alias-state-error-primary)}
.btc-stat[data-level=medium] .btc-stat-value{color:var(--dsw-alias-state-warn-label)}
.btc-warn{margin-top:10px;padding:8px 10px;border-radius:8px;border:1px solid var(--dsw-alias-state-warn-primary);background:var(--dsw-alias-state-warn-tertiary);color:var(--dsw-alias-label-primary);font-size:12px;line-height:18px}
.btc-warn + .btc-warn{margin-top:6px}
.btc-section{margin-top:14px;font-size:12px;line-height:18px;font-weight:600;color:var(--dsw-alias-label-secondary)}
.btc-top{margin:6px 0 0;padding:0;list-style:none}
.btc-top li{display:flex;gap:8px;align-items:baseline;padding:4px 0}
.btc-top-text{min-width:0;overflow-wrap:anywhere}
.btc-top-loc{color:var(--dsw-alias-label-tertiary)}
.btc-badge{flex:none;display:inline-block;padding:0 6px;border-radius:4px;font-size:11px;line-height:18px;font-weight:600;white-space:nowrap}
.btc-badge[data-level=high]{color:var(--dsw-alias-state-error-primary);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 14%,transparent)}
.btc-badge[data-level=medium]{color:var(--dsw-alias-state-warn-label);background:var(--dsw-alias-state-warn-tertiary)}
.btc-badge[data-level=low]{color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-2)}
.btc-badge[data-kind=source]{color:var(--dsw-alias-label-secondary);background:transparent;border:0.5px solid var(--dsw-alias-border-l2);font-weight:500}
.btc-more{margin-top:6px;color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px}
.btc-foot{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:12px}
.btc-disclaimer{flex:1;min-width:120px;color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px}
.btc-pending{display:flex;gap:10px;align-items:flex-start}
.btc-spinner{flex:none;width:14px;height:14px;margin-top:3px;border-radius:50%;border:2px solid var(--dsw-alias-border-l2);border-top-color:var(--dsw-alias-label-primary);animation:btc-spin .9s linear infinite}
@keyframes btc-spin{to{transform:rotate(360deg)}}
@media (prefers-reduced-motion:reduce){.btc-spinner{animation:none}}
.btc-bar{height:4px;margin-top:8px;border-radius:2px;background:var(--dsw-alias-bg-layer-2);overflow:hidden}
.btc-bar > span{display:block;height:100%;border-radius:2px;background:var(--dsw-alias-label-primary);transition:width .4s ease}
.btc-error-text{margin-top:6px;white-space:pre-wrap;overflow-wrap:anywhere;color:var(--dsw-alias-state-error-primary)}
.btc-panel{height:100%;overflow:auto;padding:16px;box-sizing:border-box;color:var(--dsw-alias-label-primary);font-size:13px;line-height:20px}
.btc-panel-title{font-size:16px;line-height:24px;font-weight:600;overflow-wrap:anywhere}
.btc-empty{padding:48px 16px;text-align:center;color:var(--dsw-alias-label-tertiary)}
.btc-select{margin-bottom:12px;max-width:100%;padding:4px 8px;border-radius:8px;border:0.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-size:12px;line-height:18px}
.btc-filters{display:flex;flex-wrap:wrap;gap:6px;margin-top:12px}
.btc-chip{padding:2px 10px;border-radius:999px;border:0.5px solid var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:20px;cursor:pointer}
.btc-chip[aria-pressed=true]{background:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-label-primary);color:var(--dsw-alias-label-primary-inverted)}
.btc-chip:focus-visible{outline:2px solid var(--dsw-alias-border-selected);outline-offset:1px}
.btc-issue{margin-top:10px;padding:12px;border-radius:10px;background:var(--dsw-alias-card-fill);border:0.5px solid var(--dsw-alias-border-l2)}
.btc-issue-head{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.btc-issue-title{font-weight:600;min-width:0;overflow-wrap:anywhere}
.btc-issue-desc{margin-top:6px;overflow-wrap:anywhere}
.btc-field{margin-top:8px}
.btc-field-label{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}
.btc-field-value{overflow-wrap:anywhere;white-space:pre-wrap}
.btc-quote{margin-top:2px;padding:6px 10px;border-left:2px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-bg-layer-1);border-radius:0 6px 6px 0;white-space:pre-wrap;overflow-wrap:anywhere}
.btc-coverage{display:flex;flex-wrap:wrap;gap:4px;margin-top:6px}
.btc-seg{width:18px;height:6px;border-radius:3px;background:var(--dsw-alias-state-success-primary)}
.btc-seg[data-status=partial]{background:var(--dsw-alias-state-warn-primary)}
.btc-seg[data-status=failed]{background:var(--dsw-alias-state-error-primary)}
`

    const LEVELS = ['high', 'medium', 'low']

    function TenderIcon(props) {
      const size = props.size ?? 16
      return h('svg', {
        className: 'btc-icon', width: size, height: size, viewBox: '0 0 16 16', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
      },
      h('path', { d: 'M4 1.75h5.25L12.5 5v8.25a1 1 0 0 1-1 1h-7.5a1 1 0 0 1-1-1v-10.5a1 1 0 0 1 1-1Z' }),
      h('path', { d: 'M9.25 1.75V5h3.25' }),
      h('path', { d: 'm5.6 9.6 1.6 1.6 3.2-3.4' }))
    }

    /** Accept only the report layout this card was written for. */
    function asReport(meta) {
      if (typeof meta !== 'object' || meta === null) return null
      if (meta.v !== 1 || !Array.isArray(meta.issues) || !Array.isArray(meta.segments)) return null
      if (typeof meta.file !== 'object' || meta.file === null || typeof meta.file.name !== 'string') return null
      if (typeof meta.summary !== 'object' || meta.summary === null) return null
      return meta
    }

    function duration(ms, t) {
      const seconds = Math.max(0, Math.round(ms / 1000))
      return seconds < 60 ? t('seconds', { s: seconds }) : t('minutes', { m: Math.floor(seconds / 60), s: seconds % 60 })
    }

    function number(value) {
      return Number(value ?? 0).toLocaleString()
    }

    function toMarkdown(report, t) {
      const lines = [
        `# ${t('title')}：${report.file.name}`,
        '',
        `- ${t('meta', { chars: number(report.file.chars), segments: report.segments.length, time: duration(report.durationMs, t) })}`,
        `- ${new Date(report.finishedAt).toLocaleString()}`,
        `- ${t('total')} ${report.summary.total}（${t('high')} ${report.summary.high} / ${t('medium')} ${report.summary.medium} / ${t('low')} ${report.summary.low}）`,
        `- ${t('basis', { regulations: report.regulationsMatched, rules: report.rulesApplied })}`,
        '',
      ]
      for (const warning of report.warnings ?? []) lines.push(`> ⚠ ${warning.message}`, '')
      for (const level of LEVELS) {
        const issues = report.issues.filter(issue => issue.severity === level)
        if (issues.length === 0) continue
        lines.push(`## ${t(`${level}Full`)}（${issues.length}）`, '')
        issues.forEach((issue, index) => {
          lines.push(`### ${index + 1}. ${issue.title}`, '')
          lines.push(`- ${t('location')}：${issue.location}`)
          lines.push(`- ${t(issue.source)}${issue.ruleCode ? `（${issue.ruleCode}）` : ''}`)
          if (issue.description) lines.push(`- ${issue.description}`)
          if (issue.originalText) lines.push(`- ${t('original')}：${issue.originalText}`)
          if (issue.regulation) lines.push(`- ${t('regulation')}：${issue.regulation}`)
          if (issue.suggestion) lines.push(`- ${t('suggestion')}：${issue.suggestion}`)
          if (issue.suggestedText) lines.push(`- ${t('suggested')}：${issue.suggestedText}`)
          lines.push('')
        })
      }
      lines.push('---', '', `${report.disclaimer}`)
      return lines.join('\n')
    }

    function download(report, t) {
      const blob = new Blob([toMarkdown(report, t)], { type: 'text/markdown;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `${t('title')}-${report.file.name.replace(/\.[^.]+$/, '')}.md`
      document.body.appendChild(link)
      link.click()
      link.remove()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    }

    function Stats({ report, t }) {
      const cell = (level, value, label) => h('div', { className: 'btc-stat', 'data-level': level, key: level },
        h('div', { className: 'btc-stat-value' }, number(value)),
        h('div', { className: 'btc-stat-label' }, label))
      return h('div', { className: 'btc-stats' },
        cell('total', report.summary.total, t('total')),
        cell('high', report.summary.high, t('highFull')),
        cell('medium', report.summary.medium, t('mediumFull')),
        cell('low', report.summary.low, t('lowFull')))
    }

    function Warnings({ report }) {
      return (report.warnings ?? []).map((warning, index) =>
        h('div', { className: 'btc-warn', role: 'note', key: `${warning.code}-${index}` }, warning.message))
    }

    /** Elapsed-time ticker: the Host reports counts, the browser keeps the clock moving between polls. */
    function useNow(active) {
      const [now, setNow] = useState(() => Date.now())
      useEffect(() => {
        if (!active) return undefined
        const timer = setInterval(() => { setNow(Date.now()) }, 1000)
        return () => { clearInterval(timer) }
      }, [active])
      return now
    }

    function useProgress(fetchProgress, callId, active) {
      const [progress, setProgress] = useState(null)
      useEffect(() => {
        if (!active) return undefined
        const controller = new AbortController()
        const tick = () => {
          fetchProgress(callId, controller.signal).then((value) => {
            if (!controller.signal.aborted && value !== null) setProgress(value)
          }, () => undefined)
        }
        tick()
        const timer = setInterval(tick, POLL_MS)
        return () => {
          controller.abort()
          clearInterval(timer)
        }
      }, [fetchProgress, callId, active])
      return progress
    }

    function PendingCard({ callId, fetchProgress, t }) {
      const progress = useProgress(fetchProgress, callId, true)
      const now = useNow(true)
      let line = t('preparing')
      let ratio = 0
      if (progress !== null && progress.stage === 'reading') line = t('reading')
      if (progress !== null && progress.stage !== 'reading') {
        line = t('reviewing', { done: progress.done, total: progress.total, issues: progress.issues })
        if (progress.failed > 0) line += t('reviewingFailed', { failed: progress.failed })
        ratio = progress.total > 0 ? progress.done / progress.total : 0
      }
      return h('div', { className: 'btc-card', role: 'status', 'aria-live': 'polite' },
        h('div', { className: 'btc-pending' },
          h('span', { className: 'btc-spinner', 'aria-hidden': true }),
          h('div', { style: { flex: 1, minWidth: 0 } },
            h('div', { className: 'btc-head-title' }, progress !== null && progress.fileName ? `${t('title')} · ${progress.fileName}` : t('title')),
            h('div', { className: 'btc-sub' }, line),
            progress !== null ? h('div', { className: 'btc-sub' },
              `${t('elapsed', { time: duration(now - progress.startedAt, t) })} · ${t('waitHint')}`) : null,
            h('div', { className: 'btc-bar', 'aria-hidden': true }, h('span', { style: { width: `${Math.round(ratio * 100)}%` } })))))
    }

    function FailedCard({ block, t }) {
      const text = (block.content ?? []).filter(item => item.type === 'text').map(item => item.text).join('\n')
      return h('div', { className: 'btc-card', role: 'alert' },
        h('div', { className: 'btc-head' }, h(TenderIcon, null), h('div', { className: 'btc-head-title' }, t('failed'))),
        h('div', { className: 'btc-error-text' }, text || (block.error && block.error.reason) || (block.error && block.error.code) || ''))
    }

    function ResultCard({ report, callId, openReport, remember, t }) {
      useEffect(() => { remember(callId, report) }, [remember, callId, report])
      const top = report.issues.slice(0, 3)
      return h('div', { className: 'btc-card' },
        h('div', { className: 'btc-head' },
          h(TenderIcon, null),
          h('div', { className: 'btc-head-title', title: report.file.name }, `${t('title')} · ${report.file.name}`),
          h(Button, { size: 'sm', variant: 'outline', onClick: () => { openReport(callId, report) } }, t('openReport'))),
        h('div', { className: 'btc-sub' },
          t('meta', { chars: number(report.file.chars), segments: report.segments.length, time: duration(report.durationMs, t) })),
        h(Stats, { report, t }),
        h(Warnings, { report }),
        top.length === 0
          ? h('div', { className: 'btc-section' }, t('noIssues'))
          : h(React.Fragment, null,
            h('div', { className: 'btc-section' }, t('topIssues')),
            h('ul', { className: 'btc-top' }, top.map(issue => h('li', { key: issue.id },
              h('span', { className: 'btc-badge', 'data-level': issue.severity }, t(issue.severity)),
              h('span', { className: 'btc-top-text' }, issue.title, h('span', { className: 'btc-top-loc' }, ` · ${issue.location}`))))),
            report.issues.length > top.length
              ? h('div', { className: 'btc-more' }, t('more', { count: report.issues.length - top.length }))
              : null),
        h('div', { className: 'btc-foot' },
          h('span', { className: 'btc-disclaimer' }, report.disclaimer),
          h(Button, { size: 'sm', onClick: () => { download(report, t) } }, t('export'))))
    }

    function TenderCard(props) {
      const { phase, block, callId, t } = props
      if (phase !== 'result') return h(PendingCard, { callId, fetchProgress: props.fetchProgress, t })
      if (block.isError) return h(FailedCard, { block, t })
      const report = asReport(block.meta)
      if (report === null) {
        return h('div', { className: 'btc-card' },
          h('div', { className: 'btc-head' }, h(TenderIcon, null), h('div', { className: 'btc-head-title' }, t('title'))),
          h('div', { className: 'btc-sub' }, t('unreadable')))
      }
      return h(ResultCard, { report, callId, openReport: props.openReport, remember: props.remember, t })
    }

    function Field({ label, children, quote }) {
      return h('div', { className: 'btc-field' },
        h('div', { className: 'btc-field-label' }, label),
        h('div', { className: quote ? 'btc-quote' : 'btc-field-value' }, children))
    }

    function IssueCard({ issue, t }) {
      return h('article', { className: 'btc-issue' },
        h('div', { className: 'btc-issue-head' },
          h('span', { className: 'btc-badge', 'data-level': issue.severity }, t(`${issue.severity}Full`)),
          h('span', { className: 'btc-badge', 'data-kind': 'source' }, t(issue.source)),
          h('span', { className: 'btc-issue-title' }, issue.title)),
        issue.description ? h('div', { className: 'btc-issue-desc' }, issue.description) : null,
        h(Field, { label: t('location') }, issue.location),
        issue.originalText ? h(Field, { label: t('original'), quote: true }, issue.originalText) : null,
        issue.regulation ? h(Field, { label: t('regulation') }, issue.regulation) : null,
        issue.ruleCode ? h(Field, { label: t('rule') }, issue.ruleCode) : null,
        issue.suggestion ? h(Field, { label: t('suggestion') }, issue.suggestion) : null,
        issue.suggestedText ? h(Field, { label: t('suggested'), quote: true }, issue.suggestedText) : null)
    }

    function Chip({ pressed, onClick, children }) {
      return h('button', { type: 'button', className: 'btc-chip', 'aria-pressed': pressed, onClick }, children)
    }

    function ReportView({ report, t }) {
      const [level, setLevel] = useState('all')
      const [source, setSource] = useState('all')
      const [copied, setCopied] = useState(false)
      const issues = useMemo(
        () => report.issues.filter(issue => (level === 'all' || issue.severity === level) && (source === 'all' || issue.source === source)),
        [report, level, source],
      )
      const copy = () => {
        navigator.clipboard.writeText(toMarkdown(report, t)).then(() => {
          setCopied(true)
          setTimeout(() => { setCopied(false) }, 1500)
        }, () => undefined)
      }
      const sources = ['compliance', 'rules'].filter(name => report.summary[name] > 0)
      return h(React.Fragment, null,
        h('div', { className: 'btc-panel-title' }, report.file.name),
        h('div', { className: 'btc-sub' },
          t('meta', { chars: number(report.file.chars), segments: report.segments.length, time: duration(report.durationMs, t) })),
        h('div', { className: 'btc-sub' }, t('basis', { regulations: report.regulationsMatched, rules: report.rulesApplied })),
        h(Stats, { report, t }),
        h(Warnings, { report }),
        report.segments.length > 1 ? h(React.Fragment, null,
          h('div', { className: 'btc-section' }, t('coverage')),
          h('div', { className: 'btc-coverage' }, report.segments.map(segment => h('span', {
            key: segment.index, className: 'btc-seg', 'data-status': segment.status, role: 'img',
            title: `${t(segment.status === 'ok' ? 'segmentOk' : segment.status === 'partial' ? 'segmentPartial' : 'segmentFailed', { index: segment.index })}${segment.title ? ` · ${segment.title}` : ''}`,
            'aria-label': t(segment.status === 'ok' ? 'segmentOk' : segment.status === 'partial' ? 'segmentPartial' : 'segmentFailed', { index: segment.index }),
          })))) : null,
        h('div', { className: 'btc-foot' },
          h(Button, { size: 'sm', variant: 'outline', onClick: () => { download(report, t) } }, t('export')),
          h(Button, { size: 'sm', onClick: copy }, copied ? t('copied') : t('copy'))),
        h('div', { className: 'btc-filters', role: 'group', 'aria-label': t('total') },
          h(Chip, { pressed: level === 'all', onClick: () => { setLevel('all') } }, `${t('all')} ${report.summary.total}`),
          LEVELS.filter(name => report.summary[name] > 0).map(name =>
            h(Chip, { key: name, pressed: level === name, onClick: () => { setLevel(name) } }, `${t(`${name}Full`)} ${report.summary[name]}`))),
        sources.length > 1 ? h('div', { className: 'btc-filters', role: 'group', 'aria-label': t('rule') },
          h(Chip, { pressed: source === 'all', onClick: () => { setSource('all') } }, t('all')),
          sources.map(name => h(Chip, { key: name, pressed: source === name, onClick: () => { setSource(name) } }, `${t(name)} ${report.summary[name]}`))) : null,
        issues.length === 0
          ? h('div', { className: 'btc-empty' }, report.issues.length === 0 ? t('noIssues') : t('noIssuesFiltered'))
          : issues.map(issue => h(IssueCard, { key: issue.id, issue, t })),
        h('div', { className: 'btc-sub', style: { marginTop: 16 } }, report.disclaimer))
    }

    function ReportPanel(props) {
      const { t, sessionId, select } = props
      const state = props.useReports(all => all[sessionId])
      const entries = state === undefined ? [] : Object.entries(state.reports).sort((a, b) => b[1].finishedAt - a[1].finishedAt)
      if (entries.length === 0) return h('div', { className: 'btc-panel' }, h('div', { className: 'btc-empty' }, t('empty')))
      const current = entries.find(entry => entry[0] === state.selected) ?? entries[0]
      return h('div', { className: 'btc-panel' },
        entries.length > 1 ? h('select', {
          className: 'btc-select', 'aria-label': t('pick'), value: current[0],
          onChange: (event) => { select(event.target.value) },
        }, entries.map(([callId, report]) => h('option', { key: callId, value: callId },
          `${report.file.name} · ${new Date(report.finishedAt).toLocaleTimeString()}`))) : null,
        h(ReportView, { key: current[0], report: current[1], t }))
    }

    return {
      inject: ['slots', 'locale', 'connection', 'sidebarRightTabs', 'sidebarRight'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'tender-check: labels')
        const t = ctx.locale.bind(NS)
        ctx.effect(() => {
          const style = document.createElement('style')
          style.dataset.plugin = ID
          style.textContent = CSS
          document.head.appendChild(style)
          return () => { style.remove() }
        }, 'tender-check: styles')

        // sessionId -> { selected: callId | null, reports: { [callId]: report } }
        const reports = createSnapshotStore({})
        const remember = (sessionId, callId, report, select) => {
          const all = reports.getSnapshot()
          const mine = all[sessionId] ?? { selected: null, reports: {} }
          if (mine.reports[callId] === report && (!select || mine.selected === callId)) return
          reports.set({
            ...all,
            [sessionId]: { selected: select ? callId : mine.selected, reports: { ...mine.reports, [callId]: report } },
          })
        }

        const connection = ctx.get('connection')
        const fetchProgress = async (callId, signal) => {
          const result = await connection.rpc.call(CHANNEL, 'progress', { callId }, signal)
          return result && result.ok ? result.value : null
        }

        ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({
          name: 'tool.call.toolview',
          key: TOOL,
          locale: NS,
          inject: sessionId => ({
            fetchProgress,
            remember: (callId, report) => { remember(sessionId, callId, report, false) },
            openReport: (callId, report) => {
              remember(sessionId, callId, report, true)
              ctx.sidebarRight.openTabIn(sessionId, TAB_KIND)
            },
          }),
        }, TenderCard))

        ctx.effect(() => ctx.sidebarRightTabs.register({
          id: ID,
          kind: TAB_KIND,
          priority: 'extension',
          title: () => t('reportTitle'),
          guide: [{ id: TAB_KIND, order: 60, title: () => t('reportTitle'), description: () => t('guide'), icon: TenderIcon }],
        }), 'tender-check: report tab')

        ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
          name: 'sidebar.right.pane.tab',
          key: ID,
          locale: NS,
          inject: sessionId => ({
            hooks: { reports },
            sessionId,
            select: (callId) => {
              const all = reports.getSnapshot()
              const mine = all[sessionId]
              if (mine !== undefined) reports.set({ ...all, [sessionId]: { ...mine, selected: callId } })
            },
          }),
        }, ReportPanel))
      },
    }
  },
})
