/** Split a tender document into review-sized segments along chapter boundaries. */

/** One contiguous slice of the document sent to the review service in a single call. */
export interface Segment {
  /** 1-based position in document order. */
  index: number
  /** Chapter heading in force at the start of the segment; empty when none was seen. */
  title: string
  text: string
  chars: number
}

// "第三章 评标办法", "第二部分 合同条款", "第一篇"… A real heading is short; body sentences that
// merely start with "第三章" are longer and are not treated as boundaries.
const HEADING = /^第[一二三四五六七八九十百零〇两\d]{1,4}\s*[章篇卷]|^第[一二三四五六七八九十百零〇两\d]{1,4}\s*部分/
const MAX_HEADING_CHARS = 40

/** @returns whether the paragraph is a chapter-level heading. */
export function isHeading(line: string): boolean {
  return line.length <= MAX_HEADING_CHARS && HEADING.test(line)
}

/**
 * Pack paragraphs into segments of at most `limit` characters.
 *
 * A segment prefers to end right before a chapter heading: once it is at least `preferredFill` full,
 * the next heading starts a new segment, so a chapter is not cut in half when it would fit whole in
 * the next call. A single paragraph longer than the limit is cut at the limit.
 *
 * @param text - normalized document text, one paragraph per line.
 * @param limit - maximum characters per segment.
 * @param preferredFill - fraction of `limit` after which a heading closes the segment.
 * @returns segments in document order; empty for empty text.
 */
export function splitIntoSegments(text: string, limit: number, preferredFill = 0.55): Segment[] {
  const paragraphs: string[] = []
  for (const line of text.split('\n')) {
    if (line.length === 0) continue
    if (line.length <= limit) paragraphs.push(line)
    else for (let at = 0; at < line.length; at += limit) paragraphs.push(line.slice(at, at + limit))
  }
  const segments: Segment[] = []
  let lines: string[] = []
  let chars = 0
  let currentHeading = ''
  let segmentHeading = ''
  const flush = (): void => {
    if (lines.length === 0) return
    const body = lines.join('\n')
    segments.push({ index: segments.length + 1, title: segmentHeading, text: body, chars: body.length })
    lines = []
    chars = 0
  }
  for (const paragraph of paragraphs) {
    const heading = isHeading(paragraph)
    const next = chars + paragraph.length + (lines.length > 0 ? 1 : 0)
    if (lines.length > 0 && (next > limit || (heading && chars >= limit * preferredFill))) flush()
    if (heading) currentHeading = paragraph
    if (lines.length === 0) segmentHeading = currentHeading
    chars += paragraph.length + (lines.length > 0 ? 1 : 0)
    lines.push(paragraph)
  }
  flush()
  return segments
}
