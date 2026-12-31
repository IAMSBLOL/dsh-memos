import { hostSdk } from './sdk-runtime'
import { MemosClient, MemosClientError } from './core/index'
import type { MemosAddRequest } from './core/index'
import { captureTurn, readSessionEvents } from './capture'
import {
  Config as ConfigSchema,
  configSnapshot,
  normalizeConfig,
  processEnvironment,
  resolveApiKey,
  type ConfigInput,
  type ResolvedConfig,
} from './config'
import type {
  AgentPresetsLike,
  ContextLike,
  CredentialServiceLike,
  LaunchEnvironmentLike,
  SessionLike as Session,
  SessionEventLike,
} from './dsh-contracts'
import type {
  MemosClientLike,
  MemosLifecycleController,
  MemosLifecycleDependencies,
  MemosStatusSnapshot,
  PreStepNext,
  PreStepPayload,
} from './lifecycle-types'
import { buildAddPayload, buildSearchPayload } from './payloads'
import {
  createRecallMessage,
  extractDirectUserQuery,
  insertRecallBeforeDirectUser,
  projectRecall,
} from './recall'
import { SessionWriteQueue } from './write-queue'

export type {
  MemosClientLike,
  MemosLifecycleController,
  MemosLifecycleDependencies,
  MemosStatusSnapshot,
} from './lifecycle-types'

const isSubagent = (session: Session): boolean => session.header.origin === 'subagent'

/**
 * Read the Session's current agent preset from the modern owner. The initial
 * header preset is only a fallback for hosts that lack the service.
 */
const agentPresetOf = (ctx: ContextLike, session: Session): string | undefined => {
  try {
    const presets = ctx.get('agentPresets') as AgentPresetsLike | undefined
    if (typeof presets?.presetForSession === 'function') {
      const current = presets.presetForSession(session)
      return typeof current === 'string' ? current : undefined
    }
  } catch {
    // An unavailable owner must not interrupt the turn.
  }
  return typeof session.header.agentPreset === 'string' ? session.header.agentPreset : undefined
}

const errorDescription = (error: unknown, configError: boolean): string => {
  if (configError && error instanceof Error) return error.message
  if (error instanceof Error && error.name === 'MemosClientError') return error.message
  return 'unexpected failure'
}

const launchEnvironmentOf = (ctx: ContextLike): LaunchEnvironmentLike => {
  try {
    return hostSdk.launchEnvironment.launchEnvironmentOf?.(ctx) ?? processEnvironment
  } catch {
    return processEnvironment
  }
}

export const installMemosLifecycle = (
  ctx: ContextLike,
  entry: ConfigInput = {},
  dependencies: MemosLifecycleDependencies = {},
): MemosLifecycleController => {
  const logger = dependencies.logger ?? ctx.logger('memos-cloud')
  const launchEnvironment = launchEnvironmentOf(ctx)
  const lifecycle = new AbortController()
  const writeLifecycle = new AbortController()
  const writes = new SessionWriteQueue()
  const searches = new Set<Promise<unknown>>()
  const processedTurns = new WeakMap<Session, Set<number>>()
  const warned = new Set<string>()
  let accepting = true
  let recallsInjected = 0
  let turnsCaptured = 0
  let lastRecallAt: number | undefined
  let lastAddAt: number | undefined
  let lastError: MemosStatusSnapshot['lastError']

  const warnOnce = (area: 'config' | 'search' | 'add', error: unknown): void => {
    const detail = errorDescription(error, area === 'config')
    lastError = { area, message: detail }
    const key = `${area}:${detail}`
    if (warned.has(key)) return
    warned.add(key)
    logger.warn(`MemOS ${area} skipped: ${detail}`)
  }

  const resolvedConfig = (): ResolvedConfig | undefined => {
    try {
      return normalizeConfig(configSnapshot(entry), launchEnvironment)
    } catch (error) {
      warnOnce('config', error)
      return undefined
    }
  }

  const defaultClientFactory = (config: ResolvedConfig, signal: AbortSignal, operation: 'search' | 'add'): MemosClientLike => (
    new MemosClient({
      baseURL: config.baseURL,
      timeoutMs: operation === 'search' ? config.searchTimeoutMs : config.addTimeoutMs,
      searchRetries: config.searchRetries,
      addRetries: config.addRetries,
      lifecycleSignal: signal,
      resolveApiKey: async () => {
        const credentials = ctx.get('credentials') as CredentialServiceLike | undefined
        return resolveApiKey(config, {
          launchEnvironment,
          ...(credentials === undefined ? {} : { credentials }),
        })
      },
    })
  )
  const clientFactory = dependencies.clientFactory ?? defaultClientFactory

  // ConfigEditor validates through this waterfall before persisting edits.
  // Keep cross-field constraints identical to the legacy provider's validator.
  // Cordis 4.0 passes the Fiber as `this`, 4.1+ as the first argument.
  ctx.on('internal/config', function (this: unknown, fiberOrInput: unknown, next: () => unknown) {
    const value = next()
    if (this === (ctx as { fiber?: unknown }).fiber || fiberOrInput === (ctx as { fiber?: unknown }).fiber) {
      normalizeConfig(ConfigSchema(value as never), launchEnvironment)
    }
    return value
  })

  const trackSearch = <T>(task: Promise<T>): Promise<T> => {
    searches.add(task)
    void task.finally(() => searches.delete(task)).catch(() => {})
    return task
  }

  const handlePreStep = async (
    payload: PreStepPayload,
    next: PreStepNext,
  ): Promise<Awaited<ReturnType<PreStepNext>>> => {
    const decision = await next()
    if (!accepting || payload.step !== 1 || decision.kind !== 'enter' || payload.signal.aborted) return decision
    const config = resolvedConfig()
    if (config === undefined || !config.recallEnabled) return decision
    if (isSubagent(payload.agent.session) && !config.includeSubagents) return decision
    const query = extractDirectUserQuery(decision.messages, config.maxQueryChars)
    if (query === undefined) return decision

    try {
      const client = clientFactory(config, lifecycle.signal, 'search')
      const agentPreset = agentPresetOf(ctx, payload.agent.session)
      const request = buildSearchPayload({
        config,
        sessionId: payload.agent.session.id,
        ...(agentPreset === undefined ? {} : { agentPreset }),
        query,
        ...(dependencies.platform === undefined ? {} : { platform: dependencies.platform }),
      })
      // Bound the whole recall, including retries and credential lookup. Only
      // memory IO receives this signal; expiry must not cancel the model turn.
      const deadline = new AbortController()
      const signal = AbortSignal.any([payload.signal, lifecycle.signal, deadline.signal])
      let timer: ReturnType<typeof setTimeout> | undefined
      const search = async () => {
        try {
          return await Promise.race([
            new Promise<never>((_resolve, reject) => {
              timer = setTimeout(() => {
                reject(new MemosClientError('MemOS recall timed out', { kind: 'timeout' }))
                deadline.abort()
              }, config.searchTimeoutMs)
            }),
            client.search(request, signal),
          ])
        } finally { clearTimeout(timer) }
      }
      const data = await trackSearch(search())
      if (payload.signal.aborted || lifecycle.signal.aborted) return decision
      const projection = projectRecall(data, {
        maxItemChars: dependencies.maxRecallItemChars ?? Math.min(config.maxItemChars, config.maxRecallChars),
        maxTotalChars: config.maxRecallChars,
      })
      if (projection === undefined) return decision
      recallsInjected += 1
      lastRecallAt = Date.now()
      return {
        ...decision,
        messages: insertRecallBeforeDirectUser(decision.messages, createRecallMessage(projection)),
      }
    } catch (error) {
      if (payload.signal.aborted || lifecycle.signal.aborted) return decision
      warnOnce('search', error)
      return decision
    }
  }

  const enqueueAdd = (session: Session, request: MemosAddRequest, client: MemosClientLike, config: ResolvedConfig): void => {
    writes.enqueue(session, async () => {
      try {
        if (writeLifecycle.signal.aborted) return
        await client.add(request, writeLifecycle.signal)
      } catch (error) {
        warnOnce('add', error)
      }
    // Match the client's per-attempt timeout and linear retry delay. The small
    // margin also bounds an unresponsive credential accessor or test transport.
    }, config.addTimeoutMs * (config.addRetries + 1) + 100 * config.addRetries * (config.addRetries + 1) / 2 + 1000)
  }

  const handleSessionEvent = (session: Session, event: SessionEventLike): void => {
    if (!accepting || event.type !== 'turn/end' || event.data?.reason?.kind !== 'completed') return
    const config = resolvedConfig()
    if (config === undefined || !config.addEnabled) return
    if (isSubagent(session) && !config.includeSubagents) return
    const seen = processedTurns.get(session) ?? new Set<number>()
    if (seen.has(event.data.turn)) return
    const messages = captureTurn(readSessionEvents(session), event.seq, {
      includeAssistant: config.includeAssistant,
      includeToolMemory: config.includeToolMemory,
      maxMessageChars: config.maxMessageChars,
    })
    if (messages === undefined) return
    seen.add(event.data.turn)
    processedTurns.set(session, seen)

    try {
      const client = clientFactory(config, writeLifecycle.signal, 'add')
      const agentPreset = agentPresetOf(ctx, session)
      const request = buildAddPayload({
        config,
        sessionId: session.id,
        messages,
        origin: isSubagent(session) ? 'subagent' : 'top-level',
        ...(agentPreset === undefined ? {} : { agentPreset }),
        ...(dependencies.platform === undefined ? {} : { platform: dependencies.platform }),
      })
      turnsCaptured += 1
      lastAddAt = Date.now()
      enqueueAdd(session, request, client, config)
    } catch (error) {
      warnOnce('add', error)
    }
  }

  const offPreStep = ctx.on('agent/pre-step', handlePreStep, { prepend: true })
  const offSessionEvent = ctx.on('session/event', handleSessionEvent)

  const boundedWait = async (task: Promise<void>, timeoutMs: number): Promise<boolean> => {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      return await Promise.race([
        task.then(() => true),
        new Promise<false>((resolve) => { timer = setTimeout(() => resolve(false), timeoutMs) }),
      ])
    } finally { clearTimeout(timer) }
  }

  // Headless calls sessions.flush() after whenIdle(), before appExit starts the
  // host's fixed 5s teardown timer. Disposal alone cannot protect slower writes.
  // Wait only for this session, so another agent's memory IO cannot block it.
  const offSessionFlush = ctx.on('session/flush', async (session: Session) => {
    if (!accepting) return
    const completed = await boundedWait(writes.drain(session), dependencies.shutdownTimeoutMs ?? writes.timeoutBudget(session))
    if (!completed) logger.warn('MemOS session flush timed out: queued writes unconfirmed')
  })

  const drain = async (): Promise<void> => {
    while (searches.size > 0) await Promise.allSettled([...searches])
    await writes.drain()
  }
  const disposeEffect = ctx.effect(() => async () => {
    if (!accepting) return
    accepting = false
    offPreStep()
    offSessionEvent()
    offSessionFlush()
    lifecycle.abort()
    const completed = await boundedWait(drain(), dependencies.shutdownTimeoutMs ?? writes.timeoutBudget())
    if (!completed && writes.pending > 0) logger.warn(`MemOS shutdown timed out: ${writes.pending} write(s) unconfirmed`)
    writeLifecycle.abort()
  }, 'memos-cloud lifecycle')

  const dispose = async (): Promise<void> => {
    await disposeEffect()
  }

  return {
    drain,
    dispose,
    status: (): MemosStatusSnapshot => ({
      active: accepting,
      pendingWrites: writes.pending,
      recallsInjected,
      turnsCaptured,
      ...(lastRecallAt === undefined ? {} : { lastRecallAt }),
      ...(lastAddAt === undefined ? {} : { lastAddAt }),
      ...(lastError === undefined ? {} : { lastError: { ...lastError } }),
    }),
  }
}
