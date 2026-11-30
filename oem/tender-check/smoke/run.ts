/**
 * Upgrade smoke check for the tender check plugin. Run from the repository root after
 * `pnpm install` and `pnpm run build`:
 *
 *   node --import tsx/esm oem/tender-check/smoke/run.ts
 *
 * Starts a mock BidFlow service, boots the real `dsh web` with `oem/bidflow.yml` plus a probe
 * plugin, lets the probe drive `tender_review` through the real tool registry, and judges what it
 * saw. Needs neither the real service nor a model. Exit code 0 means every check passed; the full
 * DSH log is kept in `smoke/.out/dsh.log`.
 */
import { spawn, spawnSync } from 'node:child_process'
import { createWriteStream, existsSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildDocx } from './docx.ts'
import { startMockService } from './mock-service.ts'
import type { CallFacts, ProbeFacts } from './probe.ts'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = resolve(HERE, '../../..')
const OUT = join(HERE, '.out')
const API_KEY = 'smoke-key'
const TIMEOUT_MS = 180_000

const slash = (path: string): string => path.replace(/\\/g, '/')

const PARAGRAPHS_PER_CHAPTER = 130

/**
 * Four chapters of about 8,000 characters. The plugin should send them as two segments that break
 * exactly before chapter 3; a size-only split would cut inside chapter 3 instead.
 */
function fixtureParagraphs(): string[] {
  const chapters = ['第一章 招标公告', '第二章 投标人须知', '第三章 评标办法', '第四章 合同条款']
  const paragraphs: string[] = []
  for (const chapter of chapters) {
    paragraphs.push(chapter)
    for (let index = 1; index <= PARAGRAPHS_PER_CHAPTER; index++) {
      paragraphs.push(`${chapter.slice(0, 3)}第${index}条 投标人应当按照招标文件的要求编制投标文件，对招标文件提出的实质性要求和条件作出响应，并在投标截止时间前送达。`)
    }
  }
  return paragraphs
}

async function freePort(): Promise<number> {
  const server = createServer()
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done))
  const { port } = server.address() as AddressInfo
  await new Promise<void>(done => server.close(() => { done() }))
  return port
}

function killTree(pid: number): void {
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' })
  else process.kill(pid, 'SIGTERM')
}

/** Length of chapters 1 and 2 as the plugin sees them: one paragraph per line. */
const FIRST_SEGMENT_CHARS = fixtureParagraphs().slice(0, 2 * (PARAGRAPHS_PER_CHAPTER + 1)).join('\n').length

interface Check {
  name: string
  ok: boolean
  detail: string
}

interface ReportShape {
  v?: number
  summary?: Record<string, number>
  segments?: { title?: string; chars?: number }[]
  warnings?: { code?: string }[]
}

function judge(started: boolean, facts: ProbeFacts | null, calls: { tool: string; authorized: boolean; failed: boolean }[]): Check[] {
  const checks: Check[] = [{ name: 'DSH 启动', ok: started, detail: started ? '打印了访问地址' : '没有打印访问地址，见 dsh.log' }]
  if (facts === null) {
    checks.push({ name: '探针结果', ok: false, detail: '探针没有写出结果，见 dsh.log' })
    return checks
  }
  if (facts.error !== null) checks.push({ name: '探针运行', ok: false, detail: facts.error })
  checks.push({ name: '工具已注册', ok: facts.toolRegistered, detail: facts.toolRegistered ? 'tender_review' : '30 秒内没有注册 tender_review' })
  checks.push({ name: '界面文件已登记', ok: facts.clientPath !== null, detail: facts.clientPath ?? '客户端模块表里没有 @bidflow/dsh-tender-check' })

  const review: CallFacts | null = facts.review
  if (review === null) {
    checks.push({ name: '体检全流程', ok: false, detail: '没有执行' })
  } else if (review.isError) {
    checks.push({ name: '体检全流程', ok: false, detail: `${review.errorCode ?? ''} ${review.errorMessage ?? ''}` })
  } else {
    const report = review.meta as ReportShape | null
    const summary = report?.summary ?? {}
    const titles = (report?.segments ?? []).map(segment => segment.title ?? '')
    const expected = { total: 4, high: 2, medium: 2, low: 0, compliance: 2, rules: 2 }
    const mismatch = Object.entries(expected).filter(([key, value]) => summary[key] !== value).map(([key, value]) => `${key}=${summary[key]}（应为 ${value}）`)
    checks.push({ name: '报告数据', ok: report?.v === 1 && mismatch.length === 0, detail: mismatch.length === 0 ? '4 个问题：高 2、中 2' : mismatch.join('，') })
    const firstChars = report?.segments?.[0]?.chars
    const splitOk = titles.length === 2 && titles[0] === '第一章 招标公告' && titles[1] === '第三章 评标办法' && firstChars === FIRST_SEGMENT_CHARS
    checks.push({
      name: '按章节分段',
      ok: splitOk,
      detail: `${titles.join(' | ')}；第 1 段 ${firstChars} 字${firstChars === FIRST_SEGMENT_CHARS ? '，止于第三章之前' : `，应为 ${FIRST_SEGMENT_CHARS} 字`}`,
    })
    const warnings = (report?.warnings ?? []).map(warning => warning.code)
    checks.push({ name: '失败重试', ok: warnings.length === 0, detail: warnings.length === 0 ? '一次模拟失败已重试成功' : `出现警告：${warnings.join('、')}` })
    checks.push({ name: '给模型的文字结果', ok: review.text.includes('共发现 4 个问题'), detail: review.text.split('\n')[0] ?? '' })
  }

  const unsupported = facts.unsupported
  checks.push({
    name: '不支持格式的报错',
    ok: unsupported !== null && unsupported.isError && unsupported.errorCode === 'TENDER_CHECK_UNSUPPORTED_FORMAT',
    detail: unsupported === null ? '没有执行' : `${unsupported.errorCode ?? '无错误码'}`,
  })

  const compliance = calls.filter(call => call.tool === 'bid_compliance_check').length
  const rules = calls.filter(call => call.tool === 'bid_rule_scan').length
  const unauthorized = calls.filter(call => !call.authorized).length
  checks.push({
    name: '服务调用',
    ok: compliance === 2 && rules === 3 && unauthorized === 0,
    detail: `合规审查 ${compliance} 次、规则扫描 ${rules} 次（含 1 次重试）、密钥被拒 ${unauthorized} 次`,
  })
  return checks
}

async function main(): Promise<number> {
  await rm(OUT, { recursive: true, force: true })
  await mkdir(OUT, { recursive: true })
  const fixture = join(OUT, '体检样例.docx')
  const unsupported = join(OUT, '旧格式.doc')
  const resultFile = join(OUT, 'probe-result.json')
  const probeYml = join(OUT, 'probe.yml')
  await writeFile(fixture, buildDocx(fixtureParagraphs()))
  await writeFile(unsupported, 'not a real doc file')
  await writeFile(probeYml, [
    '- insert:',
    '    - id: tender-check-smoke-probe',
    `      name: '${slash(join(HERE, 'probe.ts'))}'`,
    '      config:',
    `        fixture: '${slash(fixture)}'`,
    `        unsupported: '${slash(unsupported)}'`,
    `        resultFile: '${slash(resultFile)}'`,
    '',
  ].join('\n'), 'utf8')

  const mock = await startMockService(API_KEY)
  const port = await freePort()
  const log = createWriteStream(join(OUT, 'dsh.log'))
  const child = spawn(process.execPath, [
    '--import', 'tsx/esm', 'apps/cli/src/bin.ts', 'web',
    '--patch', './oem/bidflow.yml', '--patch', probeYml,
    '--port', String(port), '--no-open',
  ], { cwd: REPO, env: { ...process.env, BIDFLOW_MCP_URL: mock.url, BIDFLOW_MCP_KEY: API_KEY }, stdio: ['ignore', 'pipe', 'pipe'] })

  let started = false
  let exited = false
  const watch = (chunk: Buffer): void => {
    log.write(chunk)
    if (chunk.toString('utf8').includes('dsh web: http')) started = true
  }
  child.stdout.on('data', watch)
  child.stderr.on('data', watch)
  child.on('exit', () => { exited = true })

  const deadline = Date.now() + TIMEOUT_MS
  while (!existsSync(resultFile) && !exited && Date.now() < deadline) {
    await new Promise(done => setTimeout(done, 500))
  }
  // Give the server a moment to print its address if the probe finished first.
  if (!started && !exited) await new Promise(done => setTimeout(done, 3000))
  const facts = existsSync(resultFile) ? JSON.parse(await readFile(resultFile, 'utf8')) as ProbeFacts : null

  if (child.pid !== undefined && !exited) killTree(child.pid)
  await mock.close()
  log.end()

  const checks = judge(started, facts, mock.calls)
  for (const check of checks) console.log(`${check.ok ? 'PASS' : 'FAIL'}  ${check.name}：${check.detail}`)
  const failed = checks.filter(check => !check.ok).length
  console.log(failed === 0 ? `\n全部 ${checks.length} 项通过。` : `\n${failed} 项未通过。DSH 日志：${join(OUT, 'dsh.log')}`)
  return failed === 0 ? 0 : 1
}

main().then(code => { process.exit(code) }, (error: unknown) => {
  console.error(error)
  process.exit(1)
})
