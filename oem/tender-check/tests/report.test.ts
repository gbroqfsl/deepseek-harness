import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildReport, renderForModel } from '../src/report.ts'
import type { CallOutcome } from '../src/report.ts'
import type { Segment } from '../src/segment.ts'

const segment = (index: number): Segment => ({ index, title: `第${index}章`, text: 'x', chars: 1 })
const file = { name: '招标文件.docx', chars: 2 }

test('issues from both checks are normalized, deduplicated and ordered by severity', () => {
  const outcomes: CallOutcome[] = [
    {
      segment: segment(1), check: 'compliance',
      result: {
        issues: [
          { location: '第一章', issue_type: '保证金', severity: 'low', description: '低', original_text: '甲' },
          { location: '第一章', issue_type: '限制竞争', severity: 'high', description: '高', regulation_reference: '《招标投标法》第十八条', fix_suggestion: '删除', original_text: '乙' },
        ],
        regulations_matched: 4,
      },
    },
    {
      segment: segment(2), check: 'compliance',
      result: {
        // Same finding reported again by an overlapping call: punctuation and spacing differ.
        issues: [{ location: '第二章', issue_type: '限制竞争', severity: 'high', description: '高', original_text: ' 乙。' }],
        regulations_matched: 3,
      },
    },
    {
      segment: segment(1), check: 'rules',
      result: { issues: [{ rule_code: 'AR_X', rule_name: '禁止地域限制', severity: 'weird', location: '第一章', message: '中', suggestion: '改' }], rules_applied: 10 },
    },
    { segment: segment(2), check: 'rules', result: { issues: [], rules_applied: 10 } },
  ]
  const report = buildReport(file, ['compliance', 'rules'], [segment(1), segment(2)], outcomes, Date.now() - 1000)
  assert.deepEqual(report.summary, { total: 3, high: 1, medium: 1, low: 1, compliance: 2, rules: 1 })
  assert.deepEqual(report.issues.map(issue => issue.severity), ['high', 'medium', 'low'])
  assert.deepEqual(report.issues.map(issue => issue.id), ['i1', 'i2', 'i3'])
  assert.equal(report.issues[0]!.regulation, '《招标投标法》第十八条')
  assert.equal(report.issues[1]!.ruleCode, 'AR_X')
  assert.equal(report.regulationsMatched, 7)
  assert.equal(report.rulesApplied, 10)
  assert.deepEqual(report.warnings, [])
  assert.deepEqual(report.segments.map(row => row.status), ['ok', 'ok'])
})

test('failed calls, missing statute basis, missing rules and truncation are all reported as warnings', () => {
  const outcomes: CallOutcome[] = [
    { segment: segment(1), check: 'compliance', result: { issues: [], regulations_matched: 0, truncated: true } },
    { segment: segment(1), check: 'rules', result: { issues: [], rules_applied: 0 } },
    { segment: segment(2), check: 'compliance', error: '合规审查执行失败' },
    { segment: segment(2), check: 'rules', error: '审查规则扫描失败' },
    { segment: segment(3), check: 'compliance', result: { issues: [], regulations_matched: 0 } },
    { segment: segment(3), check: 'rules', error: '审查规则扫描失败' },
  ]
  const report = buildReport(file, ['compliance', 'rules'], [segment(1), segment(2), segment(3)], outcomes, Date.now())
  assert.deepEqual(report.warnings.map(warning => warning.code), ['segments-failed', 'no-regulation-basis', 'no-rules', 'truncated'])
  assert.deepEqual(report.segments.map(row => row.status), ['ok', 'failed', 'partial'])
  assert.match(report.warnings[0]!.message, /第 2 段、第 3 段/)
  const text = renderForModel(report)
  assert.match(text, /共发现 0 个问题/)
  assert.match(text, /注意：.*法规引用不可信/)
})

test('a statute-only run does not warn about agency rules', () => {
  const outcomes: CallOutcome[] = [{ segment: segment(1), check: 'compliance', result: { issues: [], regulations_matched: 2 } }]
  const report = buildReport(file, ['compliance'], [segment(1)], outcomes, Date.now())
  assert.deepEqual(report.warnings, [])
})

test('the model text lists the most severe findings and caps the list', () => {
  const issues = Array.from({ length: 45 }, (_, index) => ({
    location: `第${index}条`, issue_type: `类型${index}`, severity: 'medium', description: `描述${index}`, original_text: `原文${index}`,
  }))
  const report = buildReport(file, ['compliance'], [segment(1)], [{ segment: segment(1), check: 'compliance', result: { issues, regulations_matched: 1 } }], Date.now())
  const text = renderForModel(report)
  assert.match(text, /共发现 45 个问题/)
  assert.match(text, /^40\. /m)
  assert.doesNotMatch(text, /^41\. /m)
  assert.match(text, /其余 5 个问题见完整报告/)
  assert.match(text, /不能替代专业人员审核/)
})

test('malformed service rows are skipped instead of failing the report', () => {
  const outcomes: CallOutcome[] = [{ segment: segment(1), check: 'compliance', result: { issues: [null, 'x', { severity: 'high' }], regulations_matched: 1 } }]
  const report = buildReport(file, ['compliance'], [segment(1)], outcomes, Date.now())
  assert.equal(report.summary.total, 1)
  assert.equal(report.issues[0]!.title, '合规问题')
  assert.equal(report.issues[0]!.location, '（未标明位置）')
})
