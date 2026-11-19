import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isHeading, splitIntoSegments } from '../src/segment.ts'
import { normalizeText } from '../src/extract.ts'

const paragraph = (char: string, length: number): string => char.repeat(length)

test('a short document is one segment', () => {
  const segments = splitIntoSegments('第一章 招标公告\n正文', 1000)
  assert.equal(segments.length, 1)
  assert.equal(segments[0]!.title, '第一章 招标公告')
  assert.equal(segments[0]!.text, '第一章 招标公告\n正文')
})

test('no segment exceeds the limit and no text is lost', () => {
  const lines = Array.from({ length: 200 }, (_, index) => paragraph(String(index % 10), 37 + (index % 5)))
  const text = lines.join('\n')
  const segments = splitIntoSegments(text, 500)
  assert.ok(segments.length > 1)
  for (const segment of segments) assert.ok(segment.chars <= 500, `segment ${segment.index} has ${segment.chars} chars`)
  assert.equal(segments.map(segment => segment.text).join('\n'), text)
  assert.deepEqual(segments.map(segment => segment.index), segments.map((_, index) => index + 1))
})

test('a chapter heading starts a new segment once the current one is past the preferred fill', () => {
  const text = ['第一章 招标公告', paragraph('甲', 300), paragraph('乙', 300), '第二章 投标人须知', paragraph('丙', 300)].join('\n')
  const segments = splitIntoSegments(text, 1000)
  assert.equal(segments.length, 2)
  assert.equal(segments[1]!.title, '第二章 投标人须知')
  assert.ok(segments[1]!.text.startsWith('第二章 投标人须知'))
})

test('small chapters share a segment', () => {
  const text = ['第一章 招标公告', paragraph('甲', 100), '第二章 投标人须知', paragraph('乙', 100)].join('\n')
  assert.equal(splitIntoSegments(text, 1000).length, 1)
})

test('a segment that starts mid-chapter is titled with the chapter in force', () => {
  const text = ['第三章 评标办法', paragraph('甲', 400), paragraph('乙', 400), paragraph('丙', 400)].join('\n')
  const segments = splitIntoSegments(text, 900)
  assert.ok(segments.length >= 2)
  for (const segment of segments) assert.equal(segment.title, '第三章 评标办法')
})

test('a paragraph longer than the limit is cut at the limit', () => {
  const segments = splitIntoSegments(paragraph('长', 2500), 1000)
  assert.deepEqual(segments.map(segment => segment.chars), [1000, 1000, 500])
})

test('empty text yields no segments', () => {
  assert.deepEqual(splitIntoSegments('', 1000), [])
})

test('heading detection accepts chapter titles and rejects body sentences', () => {
  assert.ok(isHeading('第三章 评标办法'))
  assert.ok(isHeading('第二部分 合同条款及格式'))
  assert.ok(isHeading('第12章 技术标准'))
  assert.ok(!isHeading('第三章规定的资格条件应当在投标截止时间之前全部满足，否则其投标将被否决，并不予退还投标保证金。'))
  assert.ok(!isHeading('3.1 投标人资格要求'))
})

test('normalizeText keeps one paragraph per line and drops blank lines', () => {
  assert.equal(normalizeText('第一章\r\n\r\n  正文　　内容\t结束  \n\n'), '第一章\n正文 内容 结束')
})
