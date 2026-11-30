/**
 * Smoke probe, loaded into a real `dsh web` composition next to the tender check plugin.
 *
 * It waits for `tender_review` to be registered, checks that the browser half is registered with the
 * client module registry, runs the tool through the real tool registry on a fixture document and on
 * an unsupported file, and writes what it saw to `resultFile`. `run.ts` judges the result.
 */
import { writeFile } from 'node:fs/promises'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-client-modules'

export const name = 'tender-check-smoke-probe'
export const inject = ['tools', 'clientModules']

export interface Config {
  fixture: string
  unsupported: string
  resultFile: string
}

export const Config: z<Config> = z.object({
  fixture: z.string().required(),
  unsupported: z.string().required(),
  resultFile: z.string().required(),
})

const TOOL = 'tender_review'
const PACKAGE = '@bidflow/dsh-tender-check'
const REGISTRATION_TIMEOUT_MS = 30_000

/** What one tool call returned, reduced to the fields the smoke check judges. */
export interface CallFacts {
  isError: boolean
  errorCode: string | null
  errorMessage: string | null
  text: string
  meta: unknown
}

export interface ProbeFacts {
  toolRegistered: boolean
  clientPath: string | null
  review: CallFacts | null
  unsupported: CallFacts | null
  error: string | null
}

export function apply(ctx: Context, config: Config): void {
  const controller = new AbortController()
  ctx.effect(() => () => { controller.abort() }, 'tender-check smoke: cancel')
  const signal = controller.signal

  const call = async (id: string, path: string): Promise<CallFacts> => {
    const batch = await ctx.tools.execute({
      calls: [{ type: 'tool-call', id: ToolCallId(id), name: TOOL, arguments: JSON.stringify({ path }) }],
      signal,
    })
    const result = batch.results[0]?.result
    if (result === undefined) throw new Error('the registry returned no result')
    const text = result.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n')
    return result.isError
      ? { isError: true, errorCode: result.error.info?.code ?? null, errorMessage: result.error.message, text, meta: result.meta ?? null }
      : { isError: false, errorCode: null, errorMessage: null, text, meta: result.meta ?? null }
  }

  const run = async (): Promise<ProbeFacts> => {
    const facts: ProbeFacts = { toolRegistered: false, clientPath: null, review: null, unsupported: null, error: null }
    // The probe can start before the composition has loaded its tool registry; until then `get`
    // throws ToolRegistryUnavailableError, which counts as "not registered yet".
    const registered = (): boolean => {
      try {
        return ctx.tools.get(TOOL) !== undefined
      } catch {
        return false
      }
    }
    const deadline = Date.now() + REGISTRATION_TIMEOUT_MS
    while (!registered() && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 200))
      signal.throwIfAborted()
    }
    facts.toolRegistered = registered()
    facts.clientPath = ctx.clientModules.clientPath(PACKAGE) ?? null
    if (!facts.toolRegistered) return facts
    facts.review = await call('smoke-review', config.fixture)
    facts.unsupported = await call('smoke-unsupported', config.unsupported)
    return facts
  }

  void run()
    .catch((error: unknown): ProbeFacts => ({
      toolRegistered: false, clientPath: null, review: null, unsupported: null,
      error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
    }))
    .then(facts => writeFile(config.resultFile, JSON.stringify(facts, null, 2), 'utf8'))
    .catch((error: unknown) => { ctx.logger.error('tender-check smoke: cannot write the result', error) })
}
