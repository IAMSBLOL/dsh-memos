import { createRequire } from 'node:module'
import type {
  ContentBlockLike,
  CredentialRefLike,
  LaunchEnvironmentLike,
  SessionEventLike,
  UserMessageLike,
} from './dsh-contracts'

/**
 * Host SDK modules are resolved lazily at runtime through Node's resolver and
 * the DSH host's shared-module hooks. Builds and unit tests do not need them.
 */
export interface HostSdk {
  readonly credentials: { credentialRef?: (name: string) => CredentialRefLike }
  readonly launchEnvironment: { launchEnvironmentOf?: (ctx: unknown) => LaunchEnvironmentLike | undefined }
  readonly llm: {
    createUserMessage?: (input: {
      source: { kind: string; form?: string }
      content: ContentBlockLike[]
    }) => UserMessageLike
  }
  readonly session: { isAppendSurfaceEvent?: (event: SessionEventLike) => boolean }
}

type LoadResult = { ok: true; value: unknown } | { ok: false; error: unknown }

export const createHostSdk = (requireModule: (name: string) => unknown): HostSdk => {
  const modules = new Map<string, LoadResult>()
  const load = <T>(name: string): T => {
    let entry = modules.get(name)
    if (entry === undefined) {
      try {
        entry = { ok: true, value: requireModule(name) }
      } catch (error) {
        entry = { ok: false, error }
      }
      modules.set(name, entry)
    }
    if (!entry.ok) throw entry.error
    return entry.value as T
  }
  return {
    get credentials() { return load<HostSdk['credentials']>('@deepseek-ai/dsh-credentials') },
    get launchEnvironment() { return load<HostSdk['launchEnvironment']>('@deepseek-ai/dsh-launch-environment') },
    get llm() { return load<HostSdk['llm']>('@deepseek-ai/dsh-llm') },
    get session() { return load<HostSdk['session']>('@deepseek-ai/dsh-session') },
  }
}

// Failures are cached and surface only when a lifecycle asks for the module.
export const hostSdk = createHostSdk((name) => createRequire(import.meta.url)(name))
