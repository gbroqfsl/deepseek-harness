/** Turn an uploaded tender document into plain text. */
import { extname } from 'node:path'
import { TenderCheckError } from './error.ts'

/** File extensions this plugin can read. */
export const SUPPORTED_EXTENSIONS = ['.docx', '.pdf', '.txt', '.md'] as const

/**
 * Decode a text file. Chinese tender files exported from older tools are often GB18030, so an
 * invalid UTF-8 sequence falls back to that encoding instead of producing replacement characters.
 */
function decodeText(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('gb18030').decode(bytes)
  }
}

/** Collapse layout whitespace while keeping one paragraph per line. */
export function normalizeText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[\t 　 ]+/g, ' ')
    .split('\n')
    .map(line => line.trim())
    .filter(line => line.length > 0)
    .join('\n')
}

/**
 * Extract the document body as plain text.
 * @param name - file name with its extension; the extension selects the parser.
 * @param bytes - file content.
 * @returns normalized text, one paragraph per line.
 */
export async function extractText(name: string, bytes: Uint8Array): Promise<string> {
  const ext = extname(name).toLowerCase()
  let text: string
  if (ext === '.docx') {
    const mammoth = (await import('mammoth')).default
    try {
      text = (await mammoth.extractRawText({ buffer: Buffer.from(bytes) })).value
    } catch (cause) {
      throw new TenderCheckError(`无法读取 Word 文件「${name}」：文件可能已损坏或不是有效的 docx。`, 'TENDER_CHECK_UNREADABLE', { cause })
    }
  } else if (ext === '.pdf') {
    const { extractText: extractPdfText } = await import('unpdf')
    try {
      const result = await extractPdfText(new Uint8Array(bytes), { mergePages: true })
      text = Array.isArray(result.text) ? result.text.join('\n') : result.text
    } catch (cause) {
      throw new TenderCheckError(`无法读取 PDF 文件「${name}」：文件可能已损坏或已加密。`, 'TENDER_CHECK_UNREADABLE', { cause })
    }
  } else if (ext === '.txt' || ext === '.md') {
    text = decodeText(bytes)
  } else if (ext === '.doc') {
    throw new TenderCheckError(
      `暂不支持旧版 Word 格式（.doc）：「${name}」。请在 Word 或 WPS 中另存为 .docx 后重新上传。`,
      'TENDER_CHECK_UNSUPPORTED_FORMAT',
    )
  } else {
    throw new TenderCheckError(
      `不支持的文件格式「${ext || name}」。支持的格式：${SUPPORTED_EXTENSIONS.join('、')}。`,
      'TENDER_CHECK_UNSUPPORTED_FORMAT',
    )
  }
  const normalized = normalizeText(text)
  if (normalized.length < 50) {
    throw new TenderCheckError(
      `「${name}」里读不出文字（只读到 ${normalized.length} 个字）。如果是扫描件，请先做文字识别（OCR）再上传。`,
      'TENDER_CHECK_NO_TEXT',
    )
  }
  return normalized
}
