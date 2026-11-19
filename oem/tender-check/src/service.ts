/** Stateless MCP (Streamable HTTP) calls to the BidFlow tender check service. */
import { TenderCheckError } from './error.ts'

/** Connection settings resolved for one tool run. */
export interface ServiceOptions {
  url: string
  apiKey: string
  /** Budget for one service call, in milliseconds. */
  requestTimeoutMs: number
}

/** A service tool reported `isError`; `message` is the service's own Chinese explanation. */
export class ServiceToolError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ServiceToolError'
  }
}

let nextRequestId = 1

/** Read the JSON-RPC response from a JSON or a single-event SSE body. */
function parseRpcBody(contentType: string, body: string): unknown {
  if (!contentType.includes('text/event-stream')) return JSON.parse(body)
  let last: unknown
  for (const line of body.split(/\r?\n/)) {
    if (line.startsWith('data:')) last = JSON.parse(line.slice(5).trim())
  }
  if (last === undefined) throw new Error('empty event stream')
  return last
}

/**
 * Call one service tool and return its decoded JSON result.
 * @param options - endpoint, key and per-call budget.
 * @param tool - service tool name.
 * @param args - tool arguments.
 * @param signal - caller cancellation.
 * @returns the tool's JSON result object.
 * @throws ServiceToolError when the tool itself reports an error (bad input, model failure).
 * @throws TenderCheckError when the service rejects the key or cannot be reached.
 */
export async function callServiceTool(
  options: ServiceOptions, tool: string, args: Record<string, unknown>, signal: AbortSignal,
): Promise<Record<string, unknown>> {
  const timeout = AbortSignal.timeout(options.requestTimeoutMs)
  let response: Response
  let body: string
  try {
    response = await fetch(options.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'accept': 'application/json, text/event-stream',
        'authorization': `Bearer ${options.apiKey}`,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: nextRequestId++, method: 'tools/call', params: { name: tool, arguments: args } }),
      signal: AbortSignal.any([signal, timeout]),
    })
    body = await response.text()
  } catch (cause) {
    if (signal.aborted) throw cause
    if (timeout.aborted) {
      throw new ServiceToolError(`体检服务在 ${Math.round(options.requestTimeoutMs / 1000)} 秒内没有返回`)
    }
    throw new TenderCheckError(
      `连不上招标文件体检服务（${options.url}）。请确认服务已启动、地址正确。`,
      'TENDER_CHECK_SERVICE_UNAVAILABLE', { cause },
    )
  }
  if (response.status === 401 || response.status === 403) {
    throw new TenderCheckError('招标文件体检服务拒绝了访问密钥，请检查密钥配置。', 'TENDER_CHECK_UNAUTHORIZED')
  }
  if (!response.ok) throw new ServiceToolError(`体检服务返回了 HTTP ${response.status}`)
  let message: unknown
  try {
    message = parseRpcBody(response.headers.get('content-type') ?? '', body)
  } catch {
    throw new ServiceToolError('体检服务返回的内容无法解析')
  }
  const rpc = message as { error?: { message?: string }; result?: { isError?: boolean; content?: { type?: string; text?: string }[] } }
  if (rpc.error !== undefined) throw new ServiceToolError(rpc.error.message ?? '体检服务返回了错误')
  const text = (rpc.result?.content ?? []).filter(block => block.type === 'text').map(block => block.text ?? '').join('\n')
  if (rpc.result?.isError === true) throw new ServiceToolError(text || '体检服务执行失败')
  try {
    const value: unknown = JSON.parse(text)
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('not an object')
    return value as Record<string, unknown>
  } catch {
    throw new ServiceToolError('体检服务返回的结果不是预期的格式')
  }
}
