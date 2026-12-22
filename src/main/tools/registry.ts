import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { Activity, ApprovalRequest, ToolInfo } from '../../shared/types'
import type { ToolCall, ToolAnswer, ToolSpec } from '../ai/provider'
import { emit } from '../bus'
import { activityLog } from '../db'
import { abortError, isAbort } from '../errors'
import { askApproval } from './approvals'

export type Approval = Omit<ApprovalRequest, 'id'>

export interface ToolContext {
  signal: AbortSignal
}

export interface ToolResult {
  /** Sent back to the AI as JSON. */
  data: unknown
  image?: Uint8Array
}

/** A problem the AI should hear about and explain, such as "file not found". */
export class ToolError extends Error {}

export interface Tool<S extends z.ZodType = z.ZodType, P = unknown> {
  name: string
  title: string
  group: string
  description: string
  input: S
  timeoutMs: number
  asksFirst: ToolInfo['asksFirst']
  /** Short text for the activity list. Must not contain private content. */
  label(args: z.infer<S>): string
  /** Looks up exactly what will be touched. Runs before the approval, and changes nothing. */
  prepare(args: z.infer<S>, ctx: ToolContext): Promise<P>
  /** Returns what to show in the approval popup, or null when no approval is needed. */
  approval(plan: P, args: z.infer<S>): Approval | null
  run(plan: P, args: z.infer<S>, ctx: ToolContext): Promise<ToolResult>
}

type Definition<S extends z.ZodType, P> = Pick<
  Tool<S, P>,
  'name' | 'title' | 'group' | 'description' | 'input' | 'run'
> &
  Partial<Pick<Tool<S, P>, 'timeoutMs' | 'asksFirst' | 'label' | 'prepare' | 'approval'>>

const tools = new Map<string, Tool>()

export function defineTool<S extends z.ZodType, P = undefined>(def: Definition<S, P>): void {
  if (tools.has(def.name)) throw new Error(`Two tools are named ${def.name}`)
  tools.set(def.name, {
    timeoutMs: 15_000,
    asksFirst: 'never',
    label: () => def.title,
    prepare: () => Promise.resolve(undefined as P),
    approval: () => null,
    ...def
  } as unknown as Tool)
}

export const toolInfo = (): ToolInfo[] =>
  [...tools.values()].map(({ name, title, group, asksFirst }) => ({
    name,
    title,
    group,
    asksFirst
  }))

export const toolSpecs = (): ToolSpec[] =>
  [...tools.values()].map((t) => {
    const { $schema: _, ...parameters } = z.toJSONSchema(t.input) as Record<string, unknown>
    return { name: t.name, description: t.description, parameters }
  })

/** Rejects after the time limit or on Emergency Stop, even if the work itself hangs. */
async function limited<T>(
  ms: number,
  outer: AbortSignal,
  work: (signal: AbortSignal) => Promise<T>
): Promise<T> {
  const timeout = AbortSignal.timeout(ms)
  const signal = AbortSignal.any([outer, timeout])
  let onAbort: () => void = () => undefined
  const stopped = new Promise<never>((_, reject) => {
    onAbort = () =>
      reject(outer.aborted ? abortError() : new ToolError(`Took longer than ${ms / 1000} seconds`))
    if (signal.aborted) onAbort()
    else signal.addEventListener('abort', onAbort, { once: true })
  })
  try {
    return await Promise.race([work(signal), stopped])
  } finally {
    signal.removeEventListener('abort', onAbort)
  }
}

export async function runTool(call: ToolCall, signal: AbortSignal): Promise<ToolAnswer> {
  const answer = (ok: boolean, json: unknown, image?: Uint8Array): ToolAnswer => ({
    call,
    ok,
    json,
    ...(image ? { image } : {})
  })
  const tool = tools.get(call.name)
  if (!tool) return answer(false, { error: 'There is no tool with that name' })
  const parsed = tool.input.safeParse(call.args)
  if (!parsed.success) return answer(false, { error: z.prettifyError(parsed.error) })
  const args = parsed.data

  const activity: Activity = {
    id: randomUUID(),
    tool: tool.name,
    label: tool.label(args),
    status: 'running',
    startedAt: Date.now(),
    endedAt: null,
    error: null
  }
  const save = (): void => {
    activityLog.save(activity)
    emit({ type: 'activity', activity: { ...activity } })
  }
  const finish = (status: 'done' | 'failed', error: string | null = null): void => {
    Object.assign(activity, { status, error, endedAt: Date.now() })
    save()
  }
  save()

  try {
    const plan = await limited(tool.timeoutMs, signal, (s) => tool.prepare(args, { signal: s }))
    const approval = tool.approval(plan, args)
    if (approval && !(await askApproval(approval, signal))) {
      finish('failed', 'You said no')
      return answer(false, { error: 'The user did not allow this. Do not try it another way.' })
    }
    const result = await limited(tool.timeoutMs, signal, (s) => tool.run(plan, args, { signal: s }))
    signal.throwIfAborted()
    finish('done')
    return answer(true, result.data, result.image)
  } catch (error) {
    if (isAbort(error, signal)) {
      finish('failed', 'Stopped')
      throw abortError()
    }
    const message = error instanceof Error ? error.message : String(error)
    finish('failed', message.slice(0, 200))
    return answer(false, { error: message.slice(0, 500) })
  }
}
