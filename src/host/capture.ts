import { hostSdk } from './sdk-runtime'
import { truncateUnicode } from './core/index'
import type {
  MemosMessage,
  MemosTextContentBlock,
  MemosToolCall,
} from './core/index'
import type {
  ContentBlockLike,
  SessionEventLike,
  TextBlockLike,
  ToolCallBlockLike,
} from './dsh-contracts'

export interface CaptureTurnOptions {
  includeAssistant: boolean
  includeToolMemory: boolean
  maxMessageChars: number
}

export interface SessionEventReader {
  snapshotEvents?: () => readonly SessionEventLike[]
  readonly events?: readonly SessionEventLike[]
}

// Current DSH exposes immutable snapshots; rc.6 exposed the event array.
export const readSessionEvents = (session: SessionEventReader): readonly SessionEventLike[] => (
  typeof session.snapshotEvents === 'function' ? session.snapshotEvents() : session.events ?? []
)

const NON_TEXT_TOOL_RESULT = '[non-text tool result omitted]'

const isAppendSurfaceEvent = (event: SessionEventLike): boolean => {
  try {
    const check = hostSdk.session.isAppendSurfaceEvent
    if (typeof check === 'function') return check(event)
  } catch {
    // Host SDK unavailable (for example a bare unit test): fall through.
  }
  // Fallback mirroring the host rule: events without a surface mutation or
  // with an explicit append are append-surface events; replacements are not.
  const op = event.surfaceOp
  if (op === undefined || op === 'append') return true
  if (typeof op === 'object' && op !== null) return (op as { op?: unknown }).op === 'append'
  return false
}

const textContent = (content: readonly ContentBlockLike[], maxChars: number): string | undefined => {
  const text = content
    .filter((block): block is TextBlockLike => block.type === 'text')
    .map((block) => block.text.trim())
    .filter((value) => value.length > 0)
    .join('\n')
  if (text.length === 0) return undefined
  return truncateUnicode(text, maxChars)
}

const toolCalls = (
  content: readonly ContentBlockLike[],
  maxChars: number,
  resultCallIds: ReadonlySet<string>,
  emittedCallIds: Set<string>,
): MemosToolCall[] => content
  .filter((block): block is ToolCallBlockLike => block.type === 'tool-call')
  .flatMap((block) => {
    if (emittedCallIds.has(block.id) || !resultCallIds.has(block.id)) return []
    // function.arguments is raw JSON. Truncating it would produce invalid JSON,
    // so omit the whole correlated pair when the argument budget is exceeded.
    if (truncateUnicode(block.arguments, maxChars) !== block.arguments) return []
    emittedCallIds.add(block.id)
    return [{
      id: block.id,
      type: 'function' as const,
      function: {
        name: block.name,
        arguments: block.arguments,
      },
    }]
  })

const toolResultContent = (
  content: readonly ContentBlockLike[],
  maxChars: number,
): MemosTextContentBlock[] | undefined => {
  const text = textContent(content, maxChars)
    ?? truncateUnicode(NON_TEXT_TOOL_RESULT, maxChars)
  return text.length === 0 ? undefined : [{ type: 'text', text }]
}

/**
 * Session format v4 carries a tool result's call identity on the message itself
 * and keeps plain content blocks; older formats wrapped both in a `tool-result`
 * block. Read whichever shape the event carries.
 */
interface LegacyToolResult {
  readonly type: 'tool-result'
  readonly toolCallId: string
  readonly content: readonly ContentBlockLike[]
}

interface ToolResultView {
  readonly content: readonly (ContentBlockLike | LegacyToolResult)[]
  readonly toolCallId?: string
  readonly source?: { readonly callId?: string }
}

const readToolResult = (
  message: unknown,
): { callId: string | undefined; content: readonly ContentBlockLike[] } => {
  const view = message as ToolResultView
  const content = Array.isArray(view.content) ? view.content : []
  const wrapped = content.find((value): value is LegacyToolResult => value.type === 'tool-result')
  if (wrapped !== undefined) return { callId: wrapped.toolCallId, content: wrapped.content }
  return {
    callId: view.toolCallId ?? view.source?.callId,
    content: content.filter((value): value is ContentBlockLike => value.type !== 'tool-result'),
  }
}

const startIndexFor = (
  events: readonly SessionEventLike[],
  endIndex: number,
  turn: number,
): number => {
  for (let index = endIndex - 1; index >= 0; index -= 1) {
    const event = events[index]
    if (event?.type === 'turn/start' && event.data.turn === turn) return index
  }
  return -1
}

export const captureTurn = (
  events: readonly SessionEventLike[],
  turnEndSeq: number,
  options: CaptureTurnOptions,
): MemosMessage[] | undefined => {
  const endIndex = events.findIndex((event) => event.seq === turnEndSeq)
  const end = events[endIndex]
  if (end?.type !== 'turn/end' || end.data.reason.kind !== 'completed') return undefined
  const turn = end.data.turn
  const startIndex = startIndexFor(events, endIndex, turn)
  if (startIndex < 0) return undefined

  const turnEvents = events.slice(startIndex + 1, endIndex)
  const resultCallIds = new Set<string>()
  if (options.includeToolMemory) {
    for (const event of turnEvents) {
      if (event.type !== 'tool/result' || event.data.turn !== turn || !isAppendSurfaceEvent(event)) continue
      const { callId } = readToolResult(event.data.message)
      if (callId !== undefined) resultCallIds.add(callId)
    }
  }

  const messages: MemosMessage[] = []
  const emittedCallIds = new Set<string>()
  const emittedResultIds = new Set<string>()
  let hasDirectUser = false
  for (const event of turnEvents) {
    if (
      (event.type === 'user/message' || event.type === 'assistant/message' || event.type === 'tool/result')
      && !isAppendSurfaceEvent(event)
    ) continue
    if (event.type === 'user/message' && event.data.source.kind === 'user') {
      const content = textContent(event.data.content, options.maxMessageChars)
      if (content === undefined) continue
      hasDirectUser = true
      messages.push({
        id: event.data.id,
        role: 'user',
        content,
        chat_time: new Date(event.time).toISOString(),
      })
      continue
    }
    if (event.type === 'assistant/message' && event.data.turn === turn) {
      const content = options.includeAssistant
        ? textContent(event.data.message.content, options.maxMessageChars)
        : undefined
      const calls = options.includeToolMemory
        ? toolCalls(
            event.data.message.content,
            options.maxMessageChars,
            resultCallIds,
            emittedCallIds,
          )
        : []
      if (content === undefined && calls.length === 0) continue
      messages.push({
        id: event.data.message.id,
        role: 'assistant',
        ...(content === undefined ? {} : { content }),
        ...(calls.length === 0 ? {} : { tool_calls: calls }),
        chat_time: new Date(event.time).toISOString(),
      })
      continue
    }
    if (event.type !== 'tool/result' || event.data.turn !== turn || !options.includeToolMemory) continue
    const { callId, content: resultBlocks } = readToolResult(event.data.message)
    if (
      callId === undefined
      || !emittedCallIds.has(callId)
      || emittedResultIds.has(callId)
    ) continue
    const content = toolResultContent(resultBlocks, options.maxMessageChars)
    if (content === undefined) continue
    emittedResultIds.add(callId)
    messages.push({
      id: event.data.message.id,
      role: 'tool',
      tool_call_id: callId,
      content,
      chat_time: new Date(event.time).toISOString(),
    })
  }
  return hasDirectUser ? messages : undefined
}
