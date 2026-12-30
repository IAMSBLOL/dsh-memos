import type { SessionLike, UserMessageLike, PreStepDecisionLike } from './dsh-contracts'
import type { MemosAddRequest, MemosSearchData, MemosSearchRequest } from './core/index'
import type { ResolvedConfig } from './config'

export interface MemosClientLike {
  search(request: MemosSearchRequest, signal?: AbortSignal): Promise<MemosSearchData>
  add(request: MemosAddRequest, signal?: AbortSignal): Promise<unknown>
}

export interface MemosLifecycleDependencies {
  clientFactory?: (config: ResolvedConfig, lifecycleSignal: AbortSignal, operation: 'search' | 'add') => MemosClientLike
  logger?: { warn(message: string): void }
  platform?: NodeJS.Platform
  maxRecallItemChars?: number
  /** Override the computed queue budget for flush/disposal (primarily tests). */
  shutdownTimeoutMs?: number
}

export interface MemosStatusSnapshot {
  /** False once disposal started. */
  active: boolean
  /** Writes currently queued or in flight. */
  pendingWrites: number
  /** Number of turns whose recall message was injected into a model step. */
  recallsInjected: number
  /** Number of completed turns handed to the write queue. */
  turnsCaptured: number
  lastRecallAt?: number
  lastAddAt?: number
  lastError?: { area: 'config' | 'search' | 'add'; message: string }
}

export interface MemosLifecycleController {
  drain(): Promise<void>
  dispose(): Promise<void>
  status(): MemosStatusSnapshot
}

export type PreStepPayload = {
  agent: { session: SessionLike }
  messages: UserMessageLike[]
  turn: number
  step: number
  signal: AbortSignal
}

export type PreStepNext = () => Promise<PreStepDecisionLike>
