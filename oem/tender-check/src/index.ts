/**
 * Tender check plugin (Host half).
 *
 * Registers `tender_review`: read a tender document the user provided, split it into review-sized
 * segments, run the BidFlow service's compliance review and agency rule scan on every segment, and
 * merge the findings into one report. The browser half renders the report and polls this half for
 * progress over the `/bidflow-tender-check` RPC channel.
 */
import { basename } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { credentialRef, resolveCredentialRef } from '@deepseek-ai/dsh-credentials'
// Type-only imports: they declare the ctx.fs / ctx.workingDirectory / ctx.connection / ctx.webServer
// services on Context, so a signature change upstream fails the type check here.
import type {} from '@deepseek-ai/dsh-fs'
import type {} from '@deepseek-ai/dsh-working-directory'
import type {} from '@deepseek-ai/dsh-client-connection'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { TenderCheckError } from './error.ts'
import { extractText, SUPPORTED_EXTENSIONS } from './extract.ts'
import { splitIntoSegments } from './segment.ts'
import type { Segment } from './segment.ts'
import { callServiceTool, ServiceToolError } from './service.ts'
import type { ServiceOptions } from './service.ts'
import { buildReport, renderForModel } from './report.ts'
import type { CallOutcome, CheckName, Report } from './report.ts'

export const name = 'bidflow-tender-check'
export const inject = ['tools', 'fs', 'workingDirectory']

/** RPC channel the browser half polls for progress. */
export const CHANNEL = '/bidflow-tender-check'

export interface Config {
  url: string
  apiKey: string
  apiKeyEnv: string
  segmentChars: number
  concurrency: number
  maxFileBytes: number
  requestTimeoutMs: number
  toolTimeoutMs: number
}

export const Config: z<Config> = z.object({
  url: z.string().default('http://localhost:48081/mcp').description('招标文件体检服务的 MCP 地址（Streamable HTTP）。'),
  apiKey: z.string().role('secret').default('').description('访问密钥。留空时改用 apiKeyEnv 指向的凭据或环境变量。'),
  apiKeyEnv: z.string().role('credential-ref').default('BIDFLOW_MCP_KEY').description('保存访问密钥的凭据名或环境变量名。'),
  segmentChars: z.natural().min(2000).max(28000).default(24000).description('每段送审的最大字数。服务端单次只审前 3 万字左右，须留出余量。'),
  concurrency: z.natural().min(1).max(8).default(3).description('同时进行的审查调用数。'),
  maxFileBytes: z.natural().min(1024).default(20 * 1024 * 1024).description('可读取的最大文件字节数。'),
  requestTimeoutMs: z.natural().min(10_000).default(300_000).description('单次服务调用的超时（毫秒）。'),
  toolTimeoutMs: z.natural().min(60_000).default(45 * 60_000).description('整次体检的超时（毫秒）。'),
})

const SERVICE_TOOL: Record<CheckName, string> = { compliance: 'bid_compliance_check', rules: 'bid_rule_scan' }
const ALL_CHECKS: CheckName[] = ['compliance', 'rules']
const PROGRESS_RETENTION_MS = 10 * 60_000

/** Live state of one run, read by the browser card while the tool call is in flight. */
interface Progress {
  stage: 'reading' | 'reviewing' | 'done' | 'failed'
  fileName: string
  chars: number
  segments: number
  /** Service calls planned / settled / failed. */
  total: number
  done: number
  failed: number
  issues: number
  startedAt: number
}

/**
 * Run `tasks` with at most `limit` in flight; a rejection stops the remaining work.
 * @param tasks - thunks to run.
 * @param limit - maximum concurrent tasks.
 */
async function runPool(tasks: (() => Promise<void>)[], limit: number): Promise<void> {
  let next = 0
  const worker = async (): Promise<void> => {
    while (next < tasks.length) await tasks[next++]!()
  }
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker))
}

export function apply(ctx: Context, config: Config): void {
  const progress = new Map<string, Progress>()
  const expiry = new Map<string, ReturnType<typeof setTimeout>>()
  ctx.effect(() => () => {
    for (const timer of expiry.values()) clearTimeout(timer)
    expiry.clear()
    progress.clear()
  }, 'tender-check: progress records')
  const settle = (callId: string, stage: 'done' | 'failed'): void => {
    const record = progress.get(callId)
    if (record !== undefined) record.stage = stage
    expiry.set(callId, setTimeout(() => {
      progress.delete(callId)
      expiry.delete(callId)
    }, PROGRESS_RETENTION_MS))
  }

  // 非文档用法：参照 packages/client/connection/src/rpc-host.ts。
  // The RPC channel is an HTTP route: registering it needs the Web server in the same scope.
  ctx.inject(['connection', 'webServer'], (scope) => {
    scope.connection.rpc.handle(CHANNEL, async (method: string, payload: unknown, _signal: AbortSignal, peer: { principal: { kind: string } }) => {
      if (peer.principal.kind !== 'owner') {
        return { ok: false, error: { code: 'tender-check/forbidden', message: 'Owner access required.', details: {} } }
      }
      if (method !== 'progress' || typeof payload !== 'object' || payload === null) {
        return { ok: false, error: { code: 'tender-check/bad-request', message: 'Unknown request.', details: {} } }
      }
      const callId = (payload as { callId?: unknown }).callId
      return { ok: true, value: typeof callId === 'string' ? progress.get(callId) ?? null : null }
    })
  })

  async function resolveOptions(): Promise<ServiceOptions> {
    const apiKey = config.apiKey !== ''
      ? config.apiKey
      : await resolveCredentialRef(ctx, credentialRef(config.apiKeyEnv))
    if (apiKey === undefined || apiKey === '') {
      throw new TenderCheckError(
        `还没有配置招标文件体检服务的访问密钥。请设置环境变量或凭据「${config.apiKeyEnv}」，或在插件配置里填写 apiKey。`,
        'TENDER_CHECK_NOT_CONFIGURED',
      )
    }
    return { url: config.url, apiKey, requestTimeoutMs: config.requestTimeoutMs }
  }

  /** Call one check on one segment, retrying a service-side failure once. */
  async function review(options: ServiceOptions, segment: Segment, check: CheckName, signal: AbortSignal): Promise<CallOutcome> {
    let lastError = ''
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const result = await callServiceTool(options, SERVICE_TOOL[check], { text: segment.text }, signal)
        return { segment, check, result }
      } catch (error) {
        // Cancellation and configuration failures end the whole run; only a failed call is retried.
        if (signal.aborted || !(error instanceof ServiceToolError)) throw error
        lastError = error.message
      }
    }
    return { segment, check, error: lastError }
  }

  ctx.tools.register(defineTool({
    name: 'tender_review',
    description: [
      '对一份完整的招标（采购）文件做「体检」：按招投标法规做合规审查，并按招标代理机构自己的审查规则逐条扫描，返回合并后的问题清单（位置、严重程度、原文、法规依据、修改建议）。',
      '用户上传或指定了招标文件并希望审查、体检、检查合规性、找问题时使用。传入文件路径即可：工具自己读取正文、按章节分段、逐段送审并合并结果，整份文件都会被覆盖。',
      `支持 ${SUPPORTED_EXTENSIONS.join(' / ')}。一份完整招标文件通常需要 2 到 10 分钟，调用前请告诉用户需要等待。`,
      '结果会以报告卡片展示给用户，你只需要给出总体结论和优先处理项，不要逐条复述。',
    ].join('\n'),
    parameters: {
      path: { type: 'string', required: true, description: '招标文件的路径。用户上传的附件使用消息里给出的保存路径；也可以是工作区内的相对路径。' },
      checks: {
        type: 'array',
        description: '要执行的检查，默认两项都做。compliance = 按法规做合规审查；rules = 按机构审查规则集扫描。',
        items: { type: 'string', enum: ['compliance', 'rules'] },
      },
    },
    output: {
      schema: { type: 'json' },
      render: (_args, value) => [{ type: 'text', text: renderForModel(value as unknown as Report) }],
      presentationMeta: (_args, value) => value,
    },
    timeoutMs: config.toolTimeoutMs,
    async execute(args, exec) {
      const signal = exec.signal
      const startedAt = Date.now()
      const fileName = basename(args.path.replace(/\\/g, '/'))
      const record: Progress = { stage: 'reading', fileName, chars: 0, segments: 0, total: 0, done: 0, failed: 0, issues: 0, startedAt }
      progress.set(exec.callId, record)
      try {
        const options = await resolveOptions()
        const requested = (args.checks ?? []).filter((check): check is CheckName => check === 'compliance' || check === 'rules')
        const checks = requested.length > 0 ? ALL_CHECKS.filter(check => requested.includes(check)) : ALL_CHECKS

        // 非文档用法：workingDirectory.ensure 参照 packages/core/tool-registry-ptc/src/ptc.ts。
        // A call outside an agent (a direct registry call) has no working directory; fs.resolve then
        // accepts absolute paths only.
        const cwd = exec.agent === undefined ? undefined : await ctx.workingDirectory.ensure(exec.agent, signal)
        const target = await ctx.fs.resolve(args.path, cwd === undefined ? { signal } : { cwd, signal })
        const info = await ctx.fs.stat(target, signal)
        if (info === undefined || info.type !== 'file') {
          throw new TenderCheckError(`找不到文件「${target.displayPath}」。`, 'TENDER_CHECK_UNREADABLE')
        }
        if (info.size !== undefined && info.size > config.maxFileBytes) {
          throw new TenderCheckError(
            `文件「${fileName}」有 ${(info.size / 1024 / 1024).toFixed(1)} MB，超过了 ${(config.maxFileBytes / 1024 / 1024).toFixed(0)} MB 的上限。`,
            'TENDER_CHECK_TOO_LARGE',
          )
        }
        const bytes = await ctx.fs.readBytes(target, signal, config.maxFileBytes)
        const text = await extractText(fileName, bytes)
        const segments = splitIntoSegments(text, config.segmentChars)

        record.stage = 'reviewing'
        record.chars = text.length
        record.segments = segments.length
        record.total = segments.length * checks.length
        ctx.logger.info(`tender_review: ${fileName}, ${text.length} chars, ${segments.length} segment(s), checks=${checks.join('+')}`)

        const outcomes: CallOutcome[] = []
        const tasks = segments.flatMap(segment => checks.map(check => async (): Promise<void> => {
          signal.throwIfAborted()
          const outcome = await review(options, segment, check, signal)
          outcomes.push(outcome)
          record.done++
          if (outcome.result === undefined) record.failed++
          else if (Array.isArray(outcome.result.issues)) record.issues += outcome.result.issues.length
        }))
        await runPool(tasks, config.concurrency)

        if (outcomes.every(outcome => outcome.result === undefined)) {
          throw new TenderCheckError(
            `体检没有完成：${outcomes.length} 次审查调用全部失败。原因：${outcomes[0]?.error ?? '未知'}`,
            'TENDER_CHECK_ALL_FAILED',
          )
        }
        const report = buildReport({ name: fileName, chars: text.length }, checks, segments, outcomes, startedAt)
        settle(exec.callId, 'done')
        ctx.logger.info(`tender_review: ${fileName} done, ${report.summary.total} issue(s) in ${Math.round(report.durationMs / 1000)}s`)
        // The registry requires a canonical JSON value; the report is plain data.
        return JSON.parse(JSON.stringify(report))
      } catch (error) {
        settle(exec.callId, 'failed')
        throw error
      }
    },
  }))
}
