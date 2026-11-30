/** The tender check report: the JSON the Web card renders and the text the model reads. */
import type { Segment } from './segment.ts'

export type Severity = 'high' | 'medium' | 'low'
/** Which review produced an issue: statutory compliance or the agency's own rule set. */
export type IssueSource = 'compliance' | 'rules'
export type CheckName = IssueSource

/** One finding, normalized across both service tools. */
export interface Issue {
  id: string
  source: IssueSource
  severity: Severity
  /** Short label: the issue type (compliance) or the rule name (rules). */
  title: string
  location: string
  description: string
  regulation?: string | undefined
  suggestion?: string | undefined
  originalText?: string | undefined
  suggestedText?: string | undefined
  ruleCode?: string | undefined
  /** 1-based segment the issue was found in. */
  segment: number
}

/** Outcome of the review calls for one segment. */
export interface SegmentReport {
  index: number
  title: string
  chars: number
  /** `partial`: one of the checks failed; `failed`: every check failed. */
  status: 'ok' | 'partial' | 'failed'
}

/** A condition the reader must know before trusting the report. */
export interface ReportWarning {
  code: 'no-regulation-basis' | 'no-rules' | 'segments-failed' | 'truncated'
  message: string
}

/** Persisted report, version-tagged so an older card can reject a newer layout. */
export interface Report {
  v: 1
  file: { name: string; chars: number }
  checks: CheckName[]
  segments: SegmentReport[]
  summary: { total: number; high: number; medium: number; low: number; compliance: number; rules: number }
  issues: Issue[]
  warnings: ReportWarning[]
  /** Statute articles retrieved across all compliance calls. */
  regulationsMatched: number
  /** Enabled agency rules applied (the largest count any call reported). */
  rulesApplied: number
  durationMs: number
  finishedAt: number
  disclaimer: string
}

/** Raw result of one service call, kept until every call has settled. */
export interface CallOutcome {
  segment: Segment
  check: CheckName
  result?: Record<string, unknown>
  error?: string
}

const SEVERITY_ORDER: Record<Severity, number> = { high: 0, medium: 1, low: 2 }
const MAX_FIELD_CHARS = 1200

function text(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (trimmed === '') return undefined
  return trimmed.length > MAX_FIELD_CHARS ? `${trimmed.slice(0, MAX_FIELD_CHARS)}…` : trimmed
}

function severity(value: unknown): Severity {
  return value === 'high' || value === 'low' ? value : 'medium'
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

/** Whitespace- and punctuation-insensitive key used to drop the same finding reported twice. */
function dedupeKey(issue: Issue): string {
  const anchor = issue.originalText ?? `${issue.location}|${issue.description}`
  return `${issue.source}|${issue.title}|${anchor}`.replace(/[\s，。、；：,.;:"'“”‘’（）()]/g, '')
}

function toIssues(outcome: CallOutcome): Issue[] {
  const raw = outcome.result?.issues
  if (!Array.isArray(raw)) return []
  const issues: Issue[] = []
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue
    const row = item as Record<string, unknown>
    const base = { id: '', severity: severity(row.severity), location: text(row.location) ?? '（未标明位置）', segment: outcome.segment.index }
    if (outcome.check === 'compliance') {
      issues.push({
        ...base, source: 'compliance',
        title: text(row.issue_type) ?? '合规问题',
        description: text(row.description) ?? '',
        regulation: text(row.regulation_reference),
        suggestion: text(row.fix_suggestion),
        originalText: text(row.original_text),
        suggestedText: text(row.suggested_text),
      })
    } else {
      issues.push({
        ...base, source: 'rules',
        title: text(row.rule_name) ?? '审查规则',
        description: text(row.message) ?? '',
        suggestion: text(row.suggestion),
        ruleCode: text(row.rule_code),
      })
    }
  }
  return issues
}

/**
 * Merge every call outcome into one report.
 * @param file - document name and total character count.
 * @param checks - checks that were requested.
 * @param segments - all segments in document order.
 * @param outcomes - one entry per (segment, check) call.
 * @param startedAt - epoch ms when the run began.
 * @returns the report; issues are ordered by severity, then document position.
 */
export function buildReport(
  file: { name: string; chars: number }, checks: CheckName[], segments: Segment[], outcomes: CallOutcome[], startedAt: number,
): Report {
  const seen = new Set<string>()
  const issues: Issue[] = []
  let regulationsMatched = 0
  let rulesApplied = 0
  let truncated = 0
  let complianceOk = 0
  let rulesOk = 0
  let disclaimer = 'AI 辅助生成，仅供参考'
  for (const outcome of outcomes) {
    if (outcome.result === undefined) continue
    if (outcome.check === 'compliance') {
      complianceOk++
      regulationsMatched += count(outcome.result.regulations_matched)
    } else {
      rulesOk++
      rulesApplied = Math.max(rulesApplied, count(outcome.result.rules_applied))
    }
    if (outcome.result.truncated === true) truncated++
    disclaimer = text(outcome.result.disclaimer) ?? disclaimer
    for (const issue of toIssues(outcome)) {
      const key = dedupeKey(issue)
      if (seen.has(key)) continue
      seen.add(key)
      issues.push(issue)
    }
  }
  issues.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || a.segment - b.segment)
  issues.forEach((issue, index) => { issue.id = `i${index + 1}` })

  const segmentReports = segments.map((segment): SegmentReport => {
    const mine = outcomes.filter(outcome => outcome.segment.index === segment.index)
    const failed = mine.filter(outcome => outcome.result === undefined).length
    return {
      index: segment.index, title: segment.title, chars: segment.chars,
      status: failed === 0 ? 'ok' : failed === mine.length ? 'failed' : 'partial',
    }
  })

  const warnings: ReportWarning[] = []
  const failedCalls = outcomes.filter(outcome => outcome.result === undefined)
  if (failedCalls.length > 0) {
    const where = [...new Set(failedCalls.map(outcome => `第 ${outcome.segment.index} 段`))].join('、')
    warnings.push({
      code: 'segments-failed',
      message: `${failedCalls.length} 次审查调用失败（${where}），这些部分的问题可能没有被发现。原因：${failedCalls[0]?.error ?? '未知'}`,
    })
  }
  if (complianceOk > 0 && regulationsMatched === 0) {
    warnings.push({
      code: 'no-regulation-basis',
      message: '本次合规审查没有检索到法规条文（法规库不可用或未命中），结果只是按通用原则给出的，其中的法规引用不可信。',
    })
  }
  if (rulesOk > 0 && rulesApplied === 0) {
    warnings.push({ code: 'no-rules', message: '服务端没有启用任何审查规则，机构规则扫描没有实际执行，不代表文件没有问题。' })
  }
  if (truncated > 0) {
    warnings.push({ code: 'truncated', message: `有 ${truncated} 次调用的正文被服务端截断，截断之后的内容没有被审查。` })
  }

  const bySeverity = (level: Severity): number => issues.filter(issue => issue.severity === level).length
  const finishedAt = Date.now()
  return {
    v: 1, file, checks, segments: segmentReports,
    summary: {
      total: issues.length, high: bySeverity('high'), medium: bySeverity('medium'), low: bySeverity('low'),
      compliance: issues.filter(issue => issue.source === 'compliance').length,
      rules: issues.filter(issue => issue.source === 'rules').length,
    },
    issues, warnings, regulationsMatched, rulesApplied,
    durationMs: finishedAt - startedAt, finishedAt, disclaimer,
  }
}

const SEVERITY_LABEL: Record<Severity, string> = { high: '高', medium: '中', low: '低' }
const SOURCE_LABEL: Record<IssueSource, string> = { compliance: '法规', rules: '机构规则' }
const MODEL_ISSUE_LIMIT = 40
const MODEL_DESCRIPTION_CHARS = 200

function clip(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max)}…` : value
}

/**
 * Render the report for the model: complete counts, the most severe findings in brief.
 * The user reads the full report in the Web card, so the model is told not to repeat it.
 * @param report - the merged report.
 * @returns plain text for the tool result.
 */
export function renderForModel(report: Report): string {
  const { summary } = report
  const lines = [
    `招标文件体检完成：${report.file.name}（共 ${report.file.chars} 字，分 ${report.segments.length} 段审查，用时 ${Math.round(report.durationMs / 1000)} 秒）。`,
    `共发现 ${summary.total} 个问题：高 ${summary.high} / 中 ${summary.medium} / 低 ${summary.low}；法规审查 ${summary.compliance} 个，机构规则扫描 ${summary.rules} 个。`,
  ]
  for (const warning of report.warnings) lines.push(`注意：${warning.message}`)
  if (report.issues.length > 0) {
    lines.push('', '问题清单（按严重程度排序）：')
    report.issues.slice(0, MODEL_ISSUE_LIMIT).forEach((issue, index) => {
      const parts = [`${index + 1}. [${SEVERITY_LABEL[issue.severity]}][${SOURCE_LABEL[issue.source]}] ${issue.location} — ${issue.title}：${clip(issue.description, MODEL_DESCRIPTION_CHARS)}`]
      if (issue.regulation !== undefined) parts.push(`依据：${clip(issue.regulation, 120)}`)
      if (issue.suggestion !== undefined) parts.push(`建议：${clip(issue.suggestion, 120)}`)
      lines.push(parts.join(' '))
    })
    if (report.issues.length > MODEL_ISSUE_LIMIT) lines.push(`……其余 ${report.issues.length - MODEL_ISSUE_LIMIT} 个问题见完整报告。`)
  }
  lines.push(
    '',
    '完整报告（含每个问题的原文、法规依据和修改建议）已经以报告卡片的形式展示给用户，用户可以筛选和导出。',
    '请不要逐条复述清单：给出总体结论，指出最需要优先处理的几项，并如实转述上面的「注意」事项。',
    `${report.disclaimer}，不能替代专业人员审核。`,
  )
  return lines.join('\n')
}
