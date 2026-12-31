import { describe, expect, it, vi } from 'vitest'
import { installMemosLifecycle } from '../../src/host/lifecycle.ts'
import type { ContextLike, PreStepDecisionLike, SessionLike } from '../../src/host/dsh-contracts.ts'
import type { MemosClientLike, MemosLifecycleDependencies } from '../../src/host/lifecycle-types.ts'
import type { MemosAddRequest, MemosSearchData, MemosSearchRequest } from '../../src/host/core/index.ts'
import { MemosClientError } from '../../src/host/core/index.ts'
import {
  createAssistantMessage,
  createUserMessage,
  type SessionEvent,
  type UserMessage,
} from '../helpers.ts'

type Listener = { fn: (...args: any[]) => unknown; options?: { prepend?: boolean } }

const createFakeContext = (services: Record<string, unknown> = {}) => {
  const listeners = new Map<string, Listener[]>()
  const warnings: string[] = []
  const disposers: Array<() => Promise<void>> = []
  const ctx = {
    fiber: {},
    on(name: string, fn: (...args: any[]) => unknown, options?: { prepend?: boolean }) {
      const entries = listeners.get(name) ?? []
      const entry: Listener = { fn, options }
      if (options?.prepend === true) entries.unshift(entry)
      else entries.push(entry)
      listeners.set(name, entries)
      return () => {
        const index = entries.indexOf(entry)
        if (index >= 0) entries.splice(index, 1)
      }
    },
    effect(setup: () => unknown, _label?: string) {
      const cleanup = setup()
      let settled: Promise<void> | undefined
      const dispose = () => {
        if (settled !== undefined) return settled
        settled = Promise.resolve().then(async () => {
          if (typeof cleanup === 'function') await (cleanup as () => unknown)()
        })
        return settled
      }
      disposers.push(dispose)
      return dispose
    },
    get(name: string) { return services[name] },
    logger() { return { warn: (message: string) => { warnings.push(message) } } },
  }
  const listenersOf = (name: string): Listener[] => listeners.get(name) ?? []
  const fire = async (name: string, ...args: unknown[]): Promise<unknown[]> => {
    const results: unknown[] = []
    for (const entry of [...listenersOf(name)]) results.push(await entry.fn(...args))
    return results
  }
  return { ctx, ctxLike: ctx as unknown as ContextLike, listeners: listenersOf, warnings, disposers, fire }
}

interface FakeSession {
  session: SessionLike
  events: SessionEvent[]
}

const createFakeSession = (id: string, header: SessionLike['header'] = {}): FakeSession => {
  const events: SessionEvent[] = []
  const session: SessionLike = {
    id,
    header,
    snapshotEvents: () => events,
  }
  return { session, events }
}

const userMessage = (text: string): UserMessage => createUserMessage({
  source: { kind: 'user' },
  content: [{ type: 'text', text }],
})

const baseConfig = {
  userId: 'user-1',
  baseURL: 'https://memos.example.test/api/openmem/v1',
} as const

type FakeClient = {
  search: ReturnType<typeof vi.fn<(request: MemosSearchRequest, signal?: AbortSignal) => Promise<MemosSearchData>>>
  add: ReturnType<typeof vi.fn<(request: MemosAddRequest, signal?: AbortSignal) => Promise<unknown>>>
}

const createFakeClient = (overrides: Partial<MemosClientLike> = {}): FakeClient => {
  const defaults = {
    search: vi.fn(async (_request: MemosSearchRequest, _signal?: AbortSignal): Promise<MemosSearchData> => ({
      memory_detail_list: [{ memory_key: 'pref', memory_value: 'User prefers dark mode', memory_type: 'fact' }],
      preference_detail_list: [],
    })),
    add: vi.fn(async (_request: MemosAddRequest, _signal?: AbortSignal): Promise<unknown> => ({ success: true })),
  }
  return { ...defaults, ...overrides } as unknown as FakeClient
}

const makeDeps = (client: MemosClientLike): MemosLifecycleDependencies => ({
  clientFactory: () => client,
  platform: 'win32',
  shutdownTimeoutMs: 2000,
})

const install = (
  entry: Record<string, unknown> = { ...baseConfig },
  overrides: Partial<MemosLifecycleDependencies> = {},
) => {
  const client = createFakeClient()
  const fake = createFakeContext()
  const controller = installMemosLifecycle(
    fake.ctxLike,
    entry,
    { ...makeDeps(client), ...overrides },
  )
  return { ...fake, client, controller }
}

const enterDecision = (messages: UserMessage[]): PreStepDecisionLike => ({ kind: 'enter', messages })

describe('installMemosLifecycle', () => {
  it('registers listeners with the 0.4 event options object and config validation', async () => {
    const { client, controller, listeners, ctx, warnings } = install()

    expect(listeners('agent/pre-step')).toHaveLength(1)
    expect(listeners('session/event')).toHaveLength(1)
    expect(listeners('session/flush')).toHaveLength(1)
    expect(listeners('internal/config')).toHaveLength(1)

    // Successive installs on the same context must prepend the recall hook.
    const second = installMemosLifecycle(ctx, { ...baseConfig }, makeDeps(client))
    expect(listeners('agent/pre-step')).toHaveLength(2)
    await second.dispose()

    const validator = listeners('internal/config')[0]!.fn
    expect(() => validator.call(ctx, ctx.fiber, () => ({ filter: {} })))
      .toThrow('filter object cannot be empty')
    expect(validator.call(ctx, ctx.fiber, () => ({ userId: 'ok' }))).toEqual({ userId: 'ok' })

    await controller.dispose()
    expect(listeners('agent/pre-step')).toHaveLength(0)
    expect(listeners('session/event')).toHaveLength(0)
    expect(listeners('session/flush')).toHaveLength(0)
    expect(warnings).toEqual([])
  })

  it('injects recalled memory before the direct user message on the first step', async () => {
    const { client, controller, listeners, ctx, warnings } = install()
    const { session } = createFakeSession('session-1')
    const direct = userMessage('What theme do I like?')
    const original = [direct]

    const handler = listeners('agent/pre-step')[0]!.fn
    const result = await handler(
      { agent: { session }, messages: original, turn: 1, step: 1, signal: new AbortController().signal },
      async () => enterDecision(original),
    ) as PreStepDecisionLike

    expect(client.search).toHaveBeenCalledTimes(1)
    const request = client.search.mock.calls[0]![0]
    expect(request).toMatchObject({
      user_id: 'user-1',
      query: 'What theme do I like?',
      source: 'deepseek_harness_win',
      memory_limit_number: 6,
    })
    expect(request.conversation_id).toBeUndefined()

    expect(result.kind).toBe('enter')
    expect(Array.isArray(result.messages)).toBe(true)
    expect(result.messages).toHaveLength(2)
    expect(result.messages[0]).toMatchObject({
      role: 'user',
      source: { kind: 'plugin:memos-cloud', form: 'recall' },
    })
    const text = (result.messages[0]!.content[0] as unknown as { text: string }).text
    expect(text).toContain('<memos-recall>')
    expect(text).toContain('User prefers dark mode')
    expect(result.messages[1]).toBe(direct)
    expect(original).toEqual([direct])
    expect(controller.status()).toMatchObject({ active: true, recallsInjected: 1 })
    expect(typeof controller.status().lastRecallAt).toBe('number')
    expect(warnings).toEqual([])
  })

  it('skips recall for later steps, non-enter decisions, and subagent sessions unless enabled', async () => {
    const { client, controller, listeners, ctx } = install()
    const { session } = createFakeSession('session-1')
    const direct = userMessage('hello')
    const handler = listeners('agent/pre-step')[0]!.fn
    const payload = { agent: { session }, messages: [direct], turn: 1, step: 1, signal: new AbortController().signal }
    const next = async () => enterDecision([direct])

    // Step 2: next() is still called, no search happens.
    const later = await handler({ ...payload, step: 2 }, next) as PreStepDecisionLike
    expect(later.messages).toEqual([direct])
    expect(client.search).not.toHaveBeenCalled()

    // Non-enter decision: returned untouched.
    const blocked = { kind: 'blocked', messages: [direct] }
    const result = await handler(payload, async () => blocked)
    expect(result).toBe(blocked)
    expect(client.search).not.toHaveBeenCalled()

    // Aborted signal.
    const abort = new AbortController()
    abort.abort()
    await handler({ ...payload, signal: abort.signal }, next)
    expect(client.search).not.toHaveBeenCalled()

    // Subagent skipped by default...
    const subagent = createFakeSession('sub-1', { origin: 'subagent' })
    await handler({ ...payload, agent: { session: subagent.session } }, next)
    expect(client.search).not.toHaveBeenCalled()

    // ...and included when configured.
    await controller.dispose()
    const enabled = install({ ...baseConfig, includeSubagents: true })
    const enabledPayload = { ...payload, agent: { session: subagent.session } }
    const enabledHandler = enabled.listeners('agent/pre-step')[0]!.fn
    const enabledResult = await enabledHandler(enabledPayload, async () => {
      const msg = userMessage('hello subagent')
      return enterDecision([msg])
    }) as PreStepDecisionLike
    expect(enabled.client.search).toHaveBeenCalledTimes(1)
    expect(enabledResult.messages).toHaveLength(2)
    await enabled.controller.dispose()
  })

  it('fails open on search errors and warns once per distinct failure', async () => {
    const client = createFakeClient({
      search: vi.fn(async () => { throw new MemosClientError('MemOS recall timed out', { kind: 'timeout' }) }),
    })
    const fake = createFakeContext()
    const controller = installMemosLifecycle(fake.ctxLike, { ...baseConfig }, makeDeps(client))
    const { session } = createFakeSession('session-err')
    const direct = userMessage('hello')
    const handler = fake.listeners('agent/pre-step')[0]!.fn
    const payload = { agent: { session }, messages: [direct], turn: 1, step: 1, signal: new AbortController().signal }
    const decision = enterDecision([direct])

    const first = await handler(payload, async () => decision)
    const second = await handler(payload, async () => decision)
    expect(first).toBe(decision)
    expect(second).toBe(decision)
    expect(fake.warnings).toEqual(['MemOS search skipped: MemOS recall timed out'])
    expect(controller.status().lastError).toEqual({ area: 'search', message: 'MemOS recall timed out' })
    await controller.dispose()
  })

  it('bounds recall with searchTimeoutMs and returns the original decision on timeout', async () => {
    const client = createFakeClient({
      search: vi.fn(() => new Promise<MemosSearchData>(() => {})),
    })
    const fake = createFakeContext()
    const controller = installMemosLifecycle(
      fake.ctxLike,
      { ...baseConfig, searchTimeoutMs: 100 },
      makeDeps(client),
    )
    const { session } = createFakeSession('session-timeout')
    const direct = userMessage('slow?')
    const decision = enterDecision([direct])
    const handler = fake.listeners('agent/pre-step')[0]!.fn
    const started = Date.now()
    const result = await handler(
      { agent: { session }, messages: [direct], turn: 1, step: 1, signal: new AbortController().signal },
      async () => decision,
    )
    expect(result).toBe(decision)
    expect(Date.now() - started).toBeLessThan(1500)
    expect(fake.warnings.join('\n')).toContain('MemOS search skipped')
    await controller.dispose()
  })

  it('queues one writeback per completed turn and drains queued writes', async () => {
    const { client, controller, listeners, ctx, warnings } = install()
    const { session, events } = createFakeSession('session-write')
    const user = userMessage('Remember my birthday')
    const assistant = createAssistantMessage({
      source: { provider: 'fixture', model: 'model' },
      content: [{ type: 'text', text: 'Noted.' }],
    })
    const endEvent: SessionEvent = {
      type: 'turn/end', seq: 4, time: 1300, data: { turn: 1, reason: { kind: 'completed' } },
    }
    events.push(
      { type: 'turn/start', seq: 1, time: 1000, data: { turn: 1 } },
      { type: 'user/message', seq: 2, time: 1100, data: user },
      { type: 'assistant/message', seq: 3, time: 1200, data: { turn: 1, step: 1, message: assistant } },
      endEvent,
    )
    const onEvent = listeners('session/event')[0]!.fn

    onEvent(session, endEvent)
    await controller.drain()
    expect(client.add).toHaveBeenCalledTimes(1)
    const request = client.add.mock.calls[0]![0]
    expect(request).toMatchObject({
      user_id: 'user-1',
      conversation_id: 'dsh:session-write',
      source: 'deepseek_harness_win',
      async_mode: true,
      allow_public: false,
      tags: ['deepseek-harness'],
      info: {
        integration: 'deepseek-harness',
        dsh_origin: 'top-level',
        dsh_tags: 'deepseek-harness',
      },
    })
    expect(request.messages).toEqual([
      expect.objectContaining({ role: 'user', content: 'Remember my birthday' }),
      expect.objectContaining({ role: 'assistant', content: 'Noted.' }),
    ])
    expect(controller.status()).toMatchObject({ turnsCaptured: 1, pendingWrites: 0 })
    expect(typeof controller.status().lastAddAt).toBe('number')

    // The same completed turn is never written twice.
    onEvent(session, endEvent)
    await controller.drain()
    expect(client.add).toHaveBeenCalledTimes(1)

    // Non-completed turn ends are ignored.
    const cancelled: SessionEvent = {
      type: 'turn/end', seq: 6, time: 1400, data: { turn: 2, reason: { kind: 'cancelled' } },
    }
    events.push(
      { type: 'turn/start', seq: 5, time: 1350, data: { turn: 2 } },
      cancelled,
    )
    onEvent(session, cancelled)
    await controller.drain()
    expect(client.add).toHaveBeenCalledTimes(1)
    expect(warnings).toEqual([])
  })

  it('skips writeback for subagents by default and for disabled add', async () => {
    const fake = createFakeContext()
    const client = createFakeClient()
    const controller = installMemosLifecycle(fake.ctxLike, { ...baseConfig }, makeDeps(client))
    const { session, events } = createFakeSession('sub-write', { origin: 'subagent' })
    const user = userMessage('subagent turn')
    const end: SessionEvent = { type: 'turn/end', seq: 3, time: 1300, data: { turn: 1, reason: { kind: 'completed' } } }
    events.push(
      { type: 'turn/start', seq: 1, time: 1000, data: { turn: 1 } },
      { type: 'user/message', seq: 2, time: 1100, data: user },
      end,
    )
    fake.listeners('session/event')[0]!.fn(session, end)
    await controller.drain()
    expect(client.add).not.toHaveBeenCalled()
    await controller.dispose()

    const disabled = install({ ...baseConfig, addEnabled: false })
    const top = createFakeSession('top-disabled')
    const endEvent: SessionEvent = { type: 'turn/end', seq: 3, time: 1300, data: { turn: 1, reason: { kind: 'completed' } } }
    top.events.push(
      { type: 'turn/start', seq: 1, time: 1000, data: { turn: 1 } },
      { type: 'user/message', seq: 2, time: 1100, data: userMessage('off') },
      endEvent,
    )
    disabled.listeners('session/event')[0]!.fn(top.session, endEvent)
    await disabled.controller.drain()
    expect(disabled.client.add).not.toHaveBeenCalled()
    await disabled.controller.dispose()
  })

  it('waits for that session’s queued writes during session/flush', async () => {
    let release: (() => void) | undefined
    const client = createFakeClient({
      add: vi.fn(async () => {
        await new Promise<void>((resolve) => { release = resolve })
        return { success: true }
      }),
    })
    const fake = createFakeContext()
    const controller = installMemosLifecycle(fake.ctxLike, { ...baseConfig }, makeDeps(client))
    const { session, events } = createFakeSession('session-flush')
    const other = createFakeSession('other')
    const end: SessionEvent = { type: 'turn/end', seq: 3, time: 1300, data: { turn: 1, reason: { kind: 'completed' } } }
    events.push(
      { type: 'turn/start', seq: 1, time: 1000, data: { turn: 1 } },
      { type: 'user/message', seq: 2, time: 1100, data: userMessage('flush me') },
      end,
    )
    fake.listeners('session/event')[0]!.fn(session, end)
    expect(controller.status().pendingWrites).toBeGreaterThanOrEqual(0)

    const flush = fake.listeners('session/flush')[0]!.fn
    let flushed = false
    const flushing = Promise.resolve(flush(session)).then(() => { flushed = true })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(flushed).toBe(false)

    // A different session's flush does not have to wait for this one.
    await Promise.race([
      Promise.resolve(flush(other.session)),
      new Promise((_, reject) => setTimeout(() => reject(new Error('unrelated flush blocked')), 500)),
    ])

    release?.()
    await flushing
    expect(flushed).toBe(true)
    await controller.drain()
    expect(client.add).toHaveBeenCalledTimes(1)
    await controller.dispose()
  })

  it('stops accepting work on dispose and tolerates repeated disposal', async () => {
    const { client, controller, listeners, ctx, warnings } = install()
    const { session } = createFakeSession('session-dispose')
    const direct = userMessage('after dispose')
    const decision = enterDecision([direct])
    const onPreStep = listeners('agent/pre-step')[0]!.fn
    const onEvent = listeners('session/event')[0]!.fn
    const onFlush = listeners('session/flush')[0]!.fn

    await controller.dispose()
    expect(controller.status().active).toBe(false)
    await expect(controller.dispose()).resolves.toBeUndefined()

    const afterPreStep = await onPreStep(
      { agent: { session }, messages: [direct], turn: 1, step: 1, signal: new AbortController().signal },
      async () => decision,
    )
    expect(afterPreStep).toBe(decision)
    expect(client.search).not.toHaveBeenCalled()
    onEvent(session, { type: 'turn/end', seq: 1, time: 1, data: { turn: 1, reason: { kind: 'completed' } } })
    await onFlush(session)
    await controller.drain()
    expect(client.add).not.toHaveBeenCalled()
    expect(warnings).toEqual([])
  })
})
