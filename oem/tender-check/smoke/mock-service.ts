/**
 * Stand-in for the BidFlow tender check MCP service: answers `tools/call` for the two review tools
 * with one fixed finding per call, so the smoke check runs without the real service or a model.
 * The first `bid_rule_scan` call fails once to exercise the plugin's retry.
 */
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

export interface MockCall {
  tool: string
  authorized: boolean
  failed: boolean
}

export interface MockService {
  url: string
  calls: MockCall[]
  close(): Promise<void>
}

/**
 * @param apiKey - the bearer key the service accepts.
 * @returns the running service; `calls` records every `tools/call` in arrival order.
 */
export async function startMockService(apiKey: string): Promise<MockService> {
  const calls: MockCall[] = []
  let ruleScanFailed = false
  const server = createServer((request, response) => {
    let raw = ''
    request.setEncoding('utf8')
    request.on('data', (chunk: string) => { raw += chunk })
    request.on('end', () => {
      const reply = (status: number, body: unknown): void => {
        response.writeHead(status, { 'content-type': 'application/json' })
        response.end(JSON.stringify(body))
      }
      let message: { id?: unknown; method?: string; params?: { name?: string; arguments?: { text?: string } } }
      try {
        message = JSON.parse(raw)
      } catch {
        reply(400, { error: 'bad json' })
        return
      }
      if (message.method !== 'tools/call') {
        reply(200, { jsonrpc: '2.0', id: message.id ?? null, error: { code: -32601, message: 'Method not found' } })
        return
      }
      const tool = message.params?.name ?? ''
      const authorized = request.headers.authorization === `Bearer ${apiKey}`
      const call: MockCall = { tool, authorized, failed: false }
      calls.push(call)
      if (!authorized) {
        reply(401, { error: 'unauthorized' })
        return
      }
      const text = message.params?.arguments?.text ?? ''
      const heading = text.split('\n')[0] ?? ''
      const result = (value: unknown, isError = false): void => {
        reply(200, { jsonrpc: '2.0', id: message.id, result: { isError, content: [{ type: 'text', text: isError ? String(value) : JSON.stringify(value) }] } })
      }
      if (tool === 'bid_compliance_check') {
        result({
          issues: [{
            location: heading, issue_type: '限制竞争', severity: 'high', description: '模拟的合规问题',
            regulation_reference: '《招标投标法》第十八条', fix_suggestion: '删除该限制性条款', original_text: `${heading}（合规）`,
          }],
          regulations_matched: 3,
        })
        return
      }
      if (tool === 'bid_rule_scan') {
        if (!ruleScanFailed) {
          ruleScanFailed = true
          call.failed = true
          result('模拟的服务端失败', true)
          return
        }
        result({
          issues: [{ rule_code: 'SMOKE_RULE', rule_name: '模拟规则', severity: 'medium', location: heading, message: '模拟的规则命中', suggestion: '按规则修改' }],
          rules_applied: 5,
        })
        return
      }
      result(`未知工具 ${tool}`, true)
    })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}/mcp`,
    calls,
    close: () => new Promise<void>(resolve => server.close(() => { resolve() })),
  }
}
