/**
 * Minimal stand-ins for the DSH message factories used by the ported tests.
 * They mirror the observable shape the plugin relies on: an id, a role, a
 * source descriptor and the content blocks — nothing is imported from DSH.
 */
let counter = 0
const nextId = (prefix: string): string => `${prefix}-${++counter}`

export type AnyBlock = { type: string; [key: string]: unknown }

export interface UserMessage {
  id: string
  role: string
  source: { kind: string; form?: string; callId?: string }
  content: AnyBlock[]
}

export interface AssistantMessage {
  id: string
  role: 'assistant'
  source: { provider: string; model: string }
  content: AnyBlock[]
}

export interface ToolResultMessage {
  id: string
  role: 'tool'
  source: { kind: 'tool'; callId?: string }
  content: AnyBlock[]
  isError: boolean
}

export interface SessionEvent {
  type: string
  seq: number
  time: number
  data: any
  surfaceOp?: unknown
  sourceEventSeqs?: number[]
  [key: string]: unknown
}

export const createUserMessage = (input: {
  source: UserMessage['source']
  content: AnyBlock[]
}): UserMessage => ({ id: nextId('user'), role: 'user', source: input.source, content: input.content })

export const createAssistantMessage = (input: {
  source: AssistantMessage['source']
  content: AnyBlock[]
}): AssistantMessage => ({
  id: nextId('assistant'),
  role: 'assistant',
  source: input.source,
  content: input.content,
})

export const createToolResultMessage = (input: {
  callId?: string
  content: AnyBlock[]
  isError?: boolean
}): ToolResultMessage => ({
  id: nextId('tool'),
  role: 'tool',
  source: { kind: 'tool', callId: input.callId },
  content: input.content,
  isError: input.isError ?? false,
})
