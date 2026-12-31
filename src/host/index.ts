/**
 * @iamsb/dsh-memos — Host half (TypeScript source, compiled to dist/index.js).
 *
 * Recalls MemOS cloud memories before the first model step of a turn and
 * captures completed turns for later recall. All memory IO is fail-open: a
 * memory outage never blocks or cancels the model turn.
 */
import type { ConfigInput } from './config'
import { installMemosLifecycle } from './lifecycle'

export const name = 'dsh-memos'
/** No required services: optional host services are read lazily through ctx.get(). */
export const inject: string[] = []

export { RuntimeConfig as Config, Config as ConfigSchema } from './config'
export { installMemosLifecycle } from './lifecycle'
export type { Config as MemosCloudConfig, ConfigInput, ResolvedConfig } from './config'
export type {
  MemosClientLike,
  MemosLifecycleController,
  MemosLifecycleDependencies,
  MemosStatusSnapshot,
} from './lifecycle'
export type {
  MemosAddRequest,
  MemosMessage,
  MemosSearchData,
  MemosSearchRequest,
} from './core/index'

export const apply = (ctx: Parameters<typeof installMemosLifecycle>[0], config: ConfigInput = {}): void => {
  installMemosLifecycle(ctx, config)
}
