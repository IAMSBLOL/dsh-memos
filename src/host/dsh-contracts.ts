/**
 * Structural contracts the plugin needs from the DSH 0.4 host, kept local so
 * the package builds and type-checks without installing host type packages.
 * They are compile-time only; every runtime object still comes from the host
 * (see sdk-runtime.ts).
 */

export interface ContentBlockLike {
  type: string
  [key: string]: unknown
}

export interface TextBlockLike extends ContentBlockLike {
  type: 'text'
  text: string
}

export interface ToolCallBlockLike extends ContentBlockLike {
  type: 'tool-call'
  id: string
  name: string
  arguments: string
}

export interface MessageSourceLike {
  kind: string
  form?: string
  callId?: string
}

export interface UserMessageLike {
  id?: string
  role?: string
  source: MessageSourceLike
  content: readonly ContentBlockLike[]
}

export interface SessionEventLike {
  type: string
  seq: number
  time: number
  /** Payloads are discriminated by `type` at runtime; never trusted structurally. */
  data: any
  /** Surface mutation applied by this event (`'append'` or a replacement). */
  surfaceOp?: unknown
}

export interface SessionLike {
  id: string
  header: { origin?: string; agentPreset?: string }
  snapshotEvents?: () => readonly SessionEventLike[]
  readonly events?: readonly SessionEventLike[]
}

export interface PreStepPayloadLike {
  agent: { session: SessionLike }
  messages: UserMessageLike[]
  turn: number
  step: number
  signal: AbortSignal
}

export interface PreStepDecisionLike {
  kind: string
  messages: UserMessageLike[]
  [key: string]: unknown
}

export type PreStepNextLike = () => Promise<PreStepDecisionLike>

export interface MemosLoggerLike {
  warn(message: string): void
}

/** Cordis-style context: only the members this plugin actually uses. */
export interface ContextLike {
  on(name: string, listener: (...args: any[]) => unknown, options?: { prepend?: boolean }): () => void
  effect(setup: () => unknown, label?: string): () => unknown
  get(name: string): unknown
  logger(name: string): MemosLoggerLike
}

export interface LaunchEnvironmentLike {
  get(name: string): { value?: string } | undefined
}

/** Opaque host credential reference; created by the host, never inspected. */
export interface CredentialRefLike {
  [key: string]: unknown
}

export interface CredentialResolutionLike {
  value?: string
  source?: string
}

export interface CredentialServiceLike {
  resolve(ref: CredentialRefLike): Promise<CredentialResolutionLike | undefined>
}

export interface AgentPresetsLike {
  presetForSession?: (session: SessionLike) => string | null | undefined
}
