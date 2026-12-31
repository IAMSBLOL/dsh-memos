# 03 · 目标架构设计

> 版本：v0.2（实现后修订）· 2026-12-30
> 读者：实现者 / 评审者。接口与数据结构以本文为准，细节行为见 [01-requirements.md](./01-requirements.md)。

## 1. 架构总览

```text
                        DSH 0.4 Host（Cordis 上下文）
┌────────────────────────────────────────────────────────────────────────────┐
│ 事件                                 服务（可选，ctx.get）                   │
│  agent/pre-step (waterfall)          credentials.resolve(ref)               │
│  session/event  (emit)               agentPresets.presetForSession(session) │
│  session/flush  (parallel)           configEditor（设置写入，不由插件调用）   │
│  internal/config (可选校验瀑布)        launchEnvironmentOf(ctx)（照旧懒加载） │
└───────────────┬───────────────────────────────┬────────────────────────────┘
                │                               │
        ┌───────▼───────────────────────────────▼──────────────────────────┐
        │                src/host/index.ts  插件入口                         │
        │  name / inject / Config(volatile) / apply(ctx, config)            │
        └───────┬──────────────────────────────────────────────────────────┘
                │ installMemosLifecycle(ctx, config, deps?)
        ┌───────▼──────────────────────────────────────────────────────────┐
        │             src/host/lifecycle.ts  生命周期控制器                   │
        │  配置快照→normalizeConfig   warnOnce   processedTurns(WeakMap)     │
        │  handlePreStep ──► recall.ts ──► payloads.ts ──► core/MemosClient  │
        │  handleSessionEvent ──► capture.ts ──► payloads.ts ──► write-queue │
        │  session/flush ──► writes.drain(session)                          │
        │  dispose(effect) ──► 取消搜索 / 有界等待写队列                      │
        │  状态更新 ──► 内存快照（controller.status()，v1 不暴露给 Client）     │
        └───────┬──────────────────────────────────────────────────────────┘
                │
        ┌───────▼───────────────┐        ┌───────────────────────────────────┐
        │  src/host/core（旧core）│        │  src/host/config.ts + validation   │
        │  MemosClient / filter / │◄──────┤  ResolvedConfig（每次调用时求值）    │
        │  payloads / projection  │        │  resolveApiKey（显式→凭据→环境）     │
        └───────┬───────────────┘        └───────────────────────────────────┘
                │ HTTP (fetch, AbortSignal)
                ▼
        MemOS Open API  baseURL + /search/memory, /add/message

Client（浏览器，独立运行，无 Host 实时数据通道）
┌─────────────────────────────────────┐       ┌──────────────────────────────┐
│ src/client/client.tsx→dist/client.js │       │ 状态快照 MemosStatusSnapshot   │
│  slot settings.section (id: memos)   │       │ 由 lifecycle 维护于内存        │
│   · API Key 状态/写入/清除           │       │ 仅 Host 侧 controller.status() │
│   · Base URL 编辑                    │       │ 不写会话日志、不注册投影        │
│ src/client/settings-model.ts（控制器）     │       │ 不暴露给 Client（V-05）        │
│ locale ns dsh-memos (zh/en)          │       └──────────────────────────────┘
└──────┬──────────────────┬────────────┘
       │ configForms      │ remote.credentials
       ▼                  ▼
  宿主配置镜像/变更      宿主凭据域（DSH 服务）
```

设计原则：

1. **宿主事件是唯一触发源**：插件不轮询会话、不修改会话日志、不追加新类型事件；只读 `decision.messages`、`session` 事件快照，只在 `agent/pre-step` 的决策中插入召回消息。
2. **每次使用时求值**：配置每次经 `configSnapshot → normalizeConfig` 求值，以支持 0.4 活配置热更新；不在激活时缓存密钥或网络客户端。
3. **IO 有界且可取消**：搜索受 deadline 与生命周期信号双重约束；写回受队列预算约束；卸载有界等待。
4. **fail-open**：业务逻辑不向宿主抛错；错误经 `warnOnce` 去重、脱敏后记录。
5. **模块可单测**：`lifecycle` 的所有外部依赖（client、logger、platform、时钟相关预算）可注入。

## 2. 源码布局（目标）

```text
src/
├── host/                    Host 半边（Node）
│   ├── index.ts             插件入口：name='dsh-memos' / inject=[] / Config / apply / 类型再导出
│   ├── config.ts            配置 schema、volatile 包装、normalizeConfig、resolveApiKey、默认访问器（默认常量自 shared/defaults.ts 再导出）
│   ├── config-validation.ts 校验与规整工具函数
│   ├── dsh-contracts.ts     对 0.4 运行时的最小手写契约（仅 interface/type + 常量 PLUGIN_ID 等，无 DSH 导入）
│   ├── dsh-llm-types.d.ts   本地垫片：declare module '@deepseek-ai/dsh-llm/types' 的 MessageSourceMap
│   ├── sdk-runtime.ts       createRequire 懒加载宿主共享模块（credentials/launch-environment/llm/session）
│   ├── lifecycle.ts         生命周期核心与控制器（含状态快照与 status()）
│   ├── lifecycle-types.ts   依赖注入接口与事件 payload 类型
│   ├── capture.ts           回合采集
│   ├── recall.ts            查询提取、召回消息构造与插入
│   ├── payloads.ts          搜索/写回请求构造
│   ├── write-queue.ts       按会话串行队列
│   └── core/                内联自 @memtensor/memos-cloud-plugin-core（Apache-2.0，9 文件）
│       ├── index.ts / types.ts / filter.ts / memos-client.ts / memos-errors.ts / memos-response.ts
│       ├── payloads.ts / recall-projection.ts / serialization.ts
│       └── README.md        来源与许可说明
├── client/                  Client 半边（Web）
│   ├── client.tsx           Client 入口（settings.section 设置页、locale、内联中英字典、最小宿主服务契约；v0.4 起无 dock）
│   └── settings-model.ts    Client 设置页状态模型（草稿/校验/保存/冲突/清除/凭据与镜像订阅；无 React）
├── shared/
│   └── defaults.ts          纯常量（默认凭据引用名、默认 Base URL、默认 userId），Host 与 Client 共用，不引入 schemastery
└── preview/                 仅 pnpm dev 本地预览
    ├── preview-host.ts      内存版 configForms / 设置镜像 / remote.credentials 模拟宿主
    └── App.tsx / App.css / main.tsx / index.css  本地预览壳（经 preview-host 调用真实 client.tsx 的 apply()，只渲染设置页并含模拟开关）

tests/
├── helpers.ts               共用夹具与事件构造器
├── host/
│   ├── core/*.spec.ts       core 逻辑（4 个：memos-client、payloads、filter、recall-projection）
│   └── *.spec.ts            config、capture、payloads、recall、lifecycle、memos-cloud.contract(live，默认跳过)
└── client/
    └── settings-model.spec.ts  设置页控制器（27 个用例，内存版 form/mirror/credentials）
```

旧的 `settings-compat.ts` 不移植；`yaml` 依赖删除。旧 `@deepseek-ai/dsh-*` 类型导入全部去掉，改为本地契约（见 §6）。

## 3. 数据流

### 3.1 召回（agent/pre-step）

```text
DSH Agent
  └─ emit 'agent/pre-step' (prepend)
       └─ lifecycle.handlePreStep(payload, next)
            1) decision = await next()
            2) 条件过滤：accepting / step===1 / kind==='enter' / !aborted
                          config 有效 && recallEnabled / 子代理策略 / 存在直接用户文本
            3) query = extractDirectUserQuery(decision.messages, maxQueryChars)
            4) client = clientFactory(config, lifecycleSignal, 'search')
               preset = agentPresetOf(ctx, session)           // 仅用于 filter 的 agent_id 与记录
               request = buildSearchPayload({ config, sessionId, agentPreset, query, platform })
            5) deadline = AbortController（searchTimeoutMs）
               signal = AbortSignal.any([payload.signal, lifecycleSignal, deadline.signal])
               data = await Promise.race([client.search(request, signal), 超时拒绝])
            6) projection = projectRecall(data, { maxItemChars: min(maxItemChars, maxRecallChars),
                                                   maxTotalChars: maxRecallChars })
               projection 为空 → 返回原 decision
            7) recallMsg = createRecallMessage(projection)   // source kind 'plugin:memos-cloud'
               return { ...decision, messages: insertBeforeFirstDirectUser(decision.messages, recallMsg) }
            catch → 若未中止：warnOnce('search', error)；返回原 decision
```

关键不变量：`next()` 只调用一次且最早被 `await`；决策字段除 `messages` 外不被修改；`payload.signal` 被中止时不告警、不插入。

### 3.2 写回（session/event → 队列）

```text
DSH Session append(turn/end completed)
  └─ emit 'session/event' (session, event)
       └─ lifecycle.handleSessionEvent
            1) 过滤：accepting / event.type==='turn/end' / reason.kind==='completed'
                      config 有效 && addEnabled / 子代理策略
            2) seen = processedTurns.get(session)；seen.has(event.data.turn) → return
            3) events = readSessionEvents(session)   // snapshotEvents() ?? session.events
               messages = captureTurn(events, event.seq, { includeAssistant, includeToolMemory,
                                                           maxMessageChars })
               messages 为空 → return
            4) seen.add(turn)
            5) request = buildAddPayload({ config, sessionId, messages, origin, agentPreset, platform })
            6) writes.enqueue(session, job, budget)
                  └─ job: client.add(request, writeLifecycleSignal)  // 失败仅 warnOnce('add', e)
```

`processedTurns` 只在**确认可写回**后写入集合（采集为空不占用 turn）；队列以 Promise 链保证同会话顺序，`job` 内部吞掉异常，保证后续任务继续。

### 3.3 刷写与卸载

```text
DSH 'session/flush' (parallel)          Plugin dispose (ctx.effect cleanup)
  └─ lifecycle.handleSessionFlush          └─ accepting=false; unsubscribe all
      └─ boundedWait(writes.drain(session),   abort(lifecycleSignal)  // 取消在途搜索
                     shutdownTimeoutMs ??       await boundedWait(drain(), budget)
                     writes.timeoutBudget(s))   if (writes.pending>0) warn(剩余数)
      超时 → logger.warn('MemOS session       abort(writeLifecycleSignal)
             flush timed out: queued
             writes unconfirmed')
```

`drain()`：先等待 `searches` 集合中所有已跟踪的召回任务 settle，再 `writes.drain()`（无参数=全部会话）。`dispose()` 返回 Promise 供测试与宿主等待。

## 4. 模块职责与接口

### 4.1 `src/host/index.ts`

```ts
export const name = 'dsh-memos'
export const inject: string[] = []
export { RuntimeConfig as Config, Config as ConfigSchema } from './config'
export const apply = (
  ctx: Parameters<typeof installMemosLifecycle>[0],
  config: ConfigInput = {},
): void => {
  installMemosLifecycle(ctx, config)
}
export { installMemosLifecycle } from './lifecycle'
export type { ConfigInput, ResolvedConfig } from './config'
export type { MemosClientLike, MemosLifecycleController, MemosLifecycleDependencies, MemosStatusSnapshot } from './lifecycle'
export type { MemosAddRequest, MemosMessage, MemosSearchData, MemosSearchRequest } from './core/index'
```

### 4.2 `src/host/config.ts`（自旧包迁移，依赖调整）

- 类型：`Config`（输入字段全部可选）、`ResolvedConfig`（内部全量解析值，含派生 `addTimeoutMs`）、`ConfigInput = Config | { get(): Config }`、`CredentialAccessor`、`RuntimeAccessors`。
- 导出：`Config`（schemastery `z.object`，字段见 04）、`RuntimeConfig = z<ConfigInput>({ type:'object', dict: Config.dict!, meta: { ...Config.meta, volatile: true } })`、`configSnapshot`、`normalizeConfig`、`resolveApiKey`、常量 `DEFAULT_API_KEY_ENV='MEMOS_API_KEY'`、`DEFAULT_BASE_URL='https://memos.memtensor.cn/api/openmem/v1'`、`DEFAULT_USER_ID='deepseek-harness-user'`（三者定义在 `src/shared/defaults.ts`，由 `config.ts` 再导出）、`SHORT_TIMEOUT_MS=5000`、`MAX_SYNC_ADD_TIMEOUT_MS=180_000`。
- `resolveApiKey(config, accessors)` 保持旧顺序；`accessors.launchEnvironment.get(name)` 返回 `{ value } | undefined`。
- **实现状态**：默认访问器在 `hostSdk.credentials.credentialRef` / `launchEnvironmentOf(ctx)` 不可用时回退为直接构造凭据引用 / `process.env` 读取；离线环境与单测走回退路径，真实宿主导出待实机确认（V-01）。

### 4.3 `src/host/lifecycle.ts`

导出：

```ts
export const installMemosLifecycle = (
  ctx: Context,
  entry: ConfigInput = {},
  dependencies?: MemosLifecycleDependencies,
): MemosLifecycleController
```

- 依赖（`MemosLifecycleDependencies`）：`clientFactory?`、`logger?`（至少 `warn`）、`platform?`、`maxRecallItemChars?`、`shutdownTimeoutMs?`（覆盖 flush/卸载预算，主要供测试）。
- 返回 `MemosLifecycleController`：`{ drain(): Promise<void>; dispose(): Promise<void>; status(): MemosStatusSnapshot }`。
- 内部状态：`accepting`、`lifecycle`/`writeLifecycle` AbortController、`writes: SessionWriteQueue`、`searches: Set<Promise>`、`processedTurns: WeakMap<Session, Set<number>>`、`warned: Set<string>`、状态计数字段（见 §4.7）。
- 事件注册：`ctx.on('agent/pre-step', handlePreStep, { prepend: true })`；`ctx.on('session/event', handleSessionEvent)`；`ctx.on('session/flush', handleFlush)`；`ctx.on('internal/config', validator)`（仅当 `this === ctx.fiber` 时调用 `normalizeConfig` 校验并返回原值）。全部在 `ctx.effect(...)` 的清理函数中注销（清理函数为 async：abort → 有界 `drain()` → abort 写信号）。
- 不再包含：`settings.register`、`prepareLegacyMigration`、`MIGRATION_GRACE_MS`、`firstStepReady`、`sessionProjections.stateOf`。
- `agentPresetOf(ctx, session)`：`agentPresets.presetForSession` → `session.header.agentPreset` 回退；`null` 视为权威空值。

### 4.4 `src/host/capture.ts`、`src/host/recall.ts`、`src/host/payloads.ts`、`src/host/write-queue.ts`

自旧包迁移，逻辑不变，变更点：

- `capture.ts`：`readSessionEvents` 保持双路径；`tool/result` 读取兼容 v4 结构；追加面判定优先用 `sdk-runtime` 的 `isAppendSurfaceEvent`，不可用时本地读 `event.surfaceOp`（`undefined` 或 `'append'` 视为追加面）。
- `recall.ts`：来源声明在 `src/host/dsh-llm-types.d.ts` 中针对 `@deepseek-ai/dsh-llm/types` 的 `MessageSourceMap` 合并 `plugin:memos-cloud`；`createRecallMessage` 优先调用宿主 `createUserMessage`，失败时手动构造 `{ role:'user', source:{ kind:'plugin:memos-cloud', form:'recall' }, content:[…] }`。
- `payloads.ts`：纯函数；依赖 `node:crypto` 的 `createHash`。
- `write-queue.ts`：与旧实现一致（`WeakMap<Session, Promise>` 链、活跃集合、预算）。

### 4.5 `src/host/core/*`（内联）

9 个文件原样复制（仅改导入路径与去掉包名引用），导出面与原 `@memtensor/memos-cloud-plugin-core` 一致：

```ts
// index.ts 再导出
export * from './types.ts'
export * from './memos-errors.ts'
export * from './memos-client.ts'
export * from './filter.ts'
export * from './payloads.ts'
export * from './recall-projection.ts'
export * from './serialization.ts'
export * from './memos-response.ts'
```

核心类型（请求/响应）：

```ts
interface MemosSearchRequest {
  user_id: string; query: string; conversation_id?: string; source: string
  memory_limit_number: number; include_preference: boolean; preference_limit_number: number
  include_tool_memory: boolean; tool_memory_limit_number: number; relativity: number
  filter?: JsonObject; knowledgebase_ids?: string[]
}
interface MemosAddRequest {
  user_id: string; conversation_id: string; messages: MemosMessage[]; source: string
  async_mode: boolean; allow_public: boolean; tags?: string[]; info?: MemosInfo
  agent_id?: string; app_id?: string; allow_knowledgebase_ids?: string[]
}
type MemosMessage = { role:'user'|'assistant'|'tool'; id?: string; content: string | MemosTextContentBlock[];
  chat_time?: string; tool_calls?: MemosToolCall[]; tool_call_id?: string }
interface MemosSearchData { memory_detail_list?: unknown[]; preference_detail_list?: unknown[];
  tool_memory_detail_list?: unknown[]; preference_note?: string }
interface MemosAddData { success?: boolean; task_id?: string; status?: string }
interface BaseResponse<T> { code: number; data?: T; message?: string }
```

> 以上为概要；实现时以复制过来的 `src/host/core/types.ts` 为准，不重新设计协议。

### 4.6 `src/host/sdk-runtime.ts`（宿主共享模块懒加载）

```ts
interface HostSdk {
  credentials: typeof import('@deepseek-ai/dsh-credentials')
  launchEnvironment: typeof import('@deepseek-ai/dsh-launch-environment')
  llm: typeof import('@deepseek-ai/dsh-llm')
  session: typeof import('@deepseek-ai/dsh-session')
}
export const createHostSdk = (requireModule: (name: string) => unknown): HostSdk => { /* 懒加载 + 缓存 */ }
export const hostSdk = createHostSdk(createRequire(import.meta.url))
```

- 保留旧模式以最大程度复用旧行为；所有调用点必须有特性检测：
  - `hostSdk.llm.createUserMessage?.(...)` → 失败时手动构造 `UserMessage`；
  - `hostSdk.session.isAppendSurfaceEvent?.(event)` → 未导出时的本地判定（写入 02 的记录）；
  - `hostSdk.credentials.credentialRef?.(name)` → 未导出时本地构造 `CredentialRef`（或依赖注入）；
  - `hostSdk.launchEnvironment.launchEnvironmentOf?.(ctx)` → 未导出时回退 `ctx.get('launchEnvironment')` / `process.env`。
- 由于插件包是 ESM 且以 `createRequire(import.meta.url)` 解析宿主共享模块，0.4 宿主必须能解析 `@deepseek-ai/dsh-*`；实机验证为 V-01。若不可用，所有调用点已有降级路径。

### 4.7 状态快照（在 `src/host/lifecycle.ts` 内，P1）

- 维护 `MemosStatusSnapshot`（只读、JSON 安全，类型定义在 `src/host/lifecycle-types.ts`）：
  ```ts
  interface MemosStatusSnapshot {
    active: boolean            // dispose 开始后为 false
    pendingWrites: number      // 队列中与在途的写回数
    recallsInjected: number    // 已注入召回消息的模型步骤数
    turnsCaptured: number      // 已交给写队列的完成回合数
    lastRecallAt?: number      // 毫秒时间戳
    lastAddAt?: number
    lastError?: { area: 'config' | 'search' | 'add'; message: string }  // 安全描述
  }
  ```
- 每次召回注入/失败、写回入队/完成、配置跳过时更新内存字段；由 lifecycle 控制器的 `status()` 返回快照。
- **v1 不向 Client 暴露**：`sessionProjections` 服务只有 `register`/`getProjections*`/`onChanged` 等，没有旧代码使用的 `stateOf`；也未查到 Client 侧读取投影的 API，因此不注册投影、不新增会话事件、不做轮询。v0.4 起 Client 不向会话输入框添加任何 UI（已移除 dock 卡片），设置页只读写配置与凭据（见 05 与 §4.8），实时运行状态接入列为 P2（V-05）。**隐私**：快照不含 API Key、Authorization、URL、记忆正文或用户输入原文。

### 4.8 Client 设置页（v0.3 新增，v0.4 移除 dock）

```text
src/client/client.tsx    apply(ctx)：
  ├─ ctx.effect(locale.register('dsh-memos', { en, zh }))
  └─ ctx.inject(['configForms', 'remote', 'remote:credentials'], (scope) => {
        const controller = new MemosSettingsController({
          form: scope.configForms.get('dsh-memos'),      // 快照 + mutate(ops, revision)
          mirror: scope.configForms.describe(),          // 设置镜像（secrets[{path,set}]）
          credentials: scope.remote.credentials,         // describe / set / unset
        })
        scope.effect(() => () => controller.dispose())
        scope.effect(() => scope.remote.$on('credentials/reference-updated', …))
        scope.effect(() => scope.on('connection/reset', …))
        scope.effect(() => scope.configForms.whileServed(['dsh-memos'], () =>
          scope.slots.inject('settings.section', () => scope.slots.register({ name: 'settings.section', id: 'memos', order: 40, label: () => t('heading'), locale: 'dsh-memos' }, MemosSettingsPage))))
     })
```

- `MemosSettingsController`（`src/client/settings-model.ts`）不依赖 React/DOM，暴露 `getSnapshot()` / `subscribe()` / `start()` / `editApiKey()` / `editBaseURL()` / `setBaseURLToDefault()` / `discard()` / `save()` / `clearStoredKey()` / `handleCredentialEvent(ref)` / `handleReconnect()` / `dispose()`；组件用 `useSyncExternalStore` 订阅。
- 数据来源与写入：配置快照/变更走 `configForms.get('dsh-memos')`（`{ status, value, base, user, revision, writable }`、`mutate([{ op: 'set'|'unset', path: ['baseURL'], value? }], expectedRevision)`，返回 `false` 表示被拒绝）；字面密钥是否已设置读取设置镜像 `describe().getSnapshot().view.namespaces[].secrets`（`path: ['apiKey']`, `set`）；密钥读写走 `remote.credentials.describe([ref])` / `.set(ref, key)` / `.unset(ref)`（`RemoteResult`，成功 `{ ok: true, value }`、失败 `{ ok: false, error }`）。默认凭据引用名与默认 Base URL 来自 `src/shared/defaults.ts`。
- 不注册 `conversation.composer.dock`、不读取 `settingsNavigation`（v0.4 已移除 dock 卡片与「打开设置」按钮）；Client 不向会话输入框添加任何 UI。
- 不接触 Host 状态快照，也不发起 MemOS 请求；不在插件层调用 `ctx.reflect.provide` 等内部机制（`settingsNavigation` 由官方 `ui-settings-general` 提供）。详细状态机与文案见 [05-ui-design.md](./05-ui-design.md)。

## 5. 状态与并发模型

| 状态 | 位置 | 生命周期 | 说明 |
| --- | --- | --- | --- |
| `processedTurns` | `WeakMap<Session, Set<number>>` | 随 Session 回收 | 写回幂等 |
| `writes` 队列 | `SessionWriteQueue` | 插件生命周期 | 会话内串行、跨会话并行 |
| `searches` | `Set<Promise>` | 插件生命周期 | 仅用于 `drain()` 追踪，不阻塞新搜索 |
| `warned` | `Set<string>` | 插件生命周期 | 告警去重（按 area+描述） |
| 状态快照 | `src/host/lifecycle.ts` 内存 | 插件生命周期 | 只读观测，不含敏感数据 |
| 配置 | 宿主传入（活引用/禁用时对象） | 宿主管理 | 每次调用 `normalizeConfig` 求值 |

不变量：插件不写会话日志，不持有跨会话全局队列；不使用定时器轮询；唯一长期定时器是每次召回/等待的短超时并保证清理。

## 6. 宿主 0.4 契约（最小手写，集中放置）

需要声明的宿主类型/结构（放 `src/host/dsh-contracts.ts`，运行时仅导出 `PLUGIN_ID` 等常量；跨模块的 LLM 来源声明放 `src/host/dsh-llm-types.d.ts`）：

```ts
// 事件负载（与 cordis_inspect 0.4.0-rc.1 目录一致）
interface PreStepPayload { agent: { session: Session }; messages: UserMessage[]; turn: number; step: number; signal: AbortSignal }
type PreStepNext = () => Promise<PreStepDecision>            // { kind: 'enter', messages,... } | 其他
interface UserMessage { id?: string; source: { kind: string; form?: string }; content: ContentBlock[] }
type ContentBlock = { type: 'text'; text: string } | { type: 'tool-call'; id: string; name: string; arguments: string } | { type: string }
interface Session {
  id: string
  header: { origin?: string; agentPreset?: string }
  snapshotEvents?: () => readonly SessionEvent[]
  events?: readonly SessionEvent[]
}
interface SessionEvent { type: string; seq: number; time: number; data: any } // 具体字段在 capture 中按旧逻辑窄化
// 0.4 LLM 类型声明位置（本地垫片）
declare module '@deepseek-ai/dsh-llm/types' {
  interface MessageSourceMap { 'plugin:memos-cloud': { kind: 'plugin:memos-cloud'; form: 'recall' } }
}
// ctx 仅用到的最小面
interface Context {
  on(name: string, fn: (...args: any[]) => any, options?: { prepend?: boolean }): () => void
  effect(fn: () => any, label?: string): () => Promise<void> | void
  get(name: string): unknown
  logger(name: string): { warn(message: string): void }
  fiber?: unknown
}
```

> 注意：模板的 `apply(ctx, config)` 中 `ctx` 由宿主注入；实现时以 0.4 的有效契约为准，并在 `src/host/dsh-contracts.ts` 顶部注释来源（DSH 0.4.0-rc.1 `cordis_inspect` 目录）。模板中 `ToolDefinition` 等与演示工具相关的类型已删除。

## 7. 关键设计决策（ADR）

| ADR | 决策 | 理由 | 代价 |
| --- | --- | --- | --- |
| ADR-01 | 发布身份使用 `@iamsb/dsh-memos`，行 id 保持 `dsh-memos` | 包名对齐 scoped 发布身份；自检脚本同时校验包名、patch 与 Client 模块 id | 不能无缝覆盖旧 `memos-cloud` 行；需要 README 说明（Q-01） |
| ADR-02 | 内联 core 到 `src/host/core/` | 去除 private workspace 依赖，独立构建/发布 | core 升级需手动同步；已保留来源与测试 |
| ADR-03 | 不静态依赖 DSH 包，用最小手写契约 + 懒加载 | 模板明确约定；兼容 0.4.0-rc 的快速迭代；避免把预览版类型固化进构建 | 需要实机验证导出（V-01/02/06）；契约需随 DSH 版本人工核对 |
| ADR-04 | 召回来源 kind 继续用 `plugin:memos-cloud` | 宿主 v3→v4 迁移已识别该 kind；消息来源是会话数据格式的一部分，改名会制造不兼容 | 与插件名 `dsh-memos` 不同，需在代码注释与 README 说明 |
| ADR-05 | 不移植旧配置自动迁移 | 0.4 配置命名空间随行 id 变化；迁移旧 `memos-cloud` 行依赖旧宿主结构 | 老用户需手工复制配置（README 给出步骤）；保留 P2 选项 |
| ADR-06 | 状态走“内存快照 + `status()`”，不新增 session 日志事件 | 遵循 0.4 最佳实践（不要 append 新 type 的 session event）；状态是过程数据，不需要持久化 | v1 Client 不接入状态（V-05：未找到 Client 读取通道），实时状态卡为 P2 |
| ADR-07 | 设置页只编辑 API Key 与 Base URL；密钥走宿主凭据域，配置走 `configForms.mutate` | 用户明确收窄范围；密钥不落插件 YAML；复用宿主修订号并发保护与设置镜像同步 | Base URL 与密钥不在同一事务：配置成功而密钥失败时前者已保存、密钥草稿保留；其余字段仍在 YAML |
| ADR-07 | 测试用注入点覆盖 IO，不 mock 模块 | `clientFactory`、`logger`、`platform`、`shutdownTimeoutMs` 均注入，测试可完全离线 | 需要维护本地 fake ctx/session 夹具 |
| ADR-08 | 沿用 Apache-2.0 许可 | 旧包 LICENSE 为 Apache-2.0；复制代码需合规 | package.json 从 UNLICENSED 改为 Apache-2.0 并附 LICENSE 文件 |

## 8. 错误分类与降级矩阵

| 场景 | 行为 | 日志 | Host 状态快照 `status()` |
| --- | --- | --- | --- |
| 无 API Key | 跳过召回/写回，不发请求，不告警 | 无 | 不变（未配置不是错误） |
| 配置非法（运行期） | 跳过对应能力 | warnOnce `MemOS config skipped: <msg>` | `lastError={ area:'config', message }` |
| 搜索超时/网络错/5xx | 返回原决策 | warnOnce `MemOS search skipped: <msg>` | `lastError={ area:'search', message }`；`lastRecallAt` 更新 |
| 搜索返回空 | 不插入 | 无 | `lastRecallAt` 更新；`recallsInjected` 不变 |
| 写回失败 | 任务吞错，队列继续 | warnOnce `MemOS add skipped: <msg>` | `lastError={ area:'add', message }`；`lastAddAt` 更新 |
| 会话 flush 超时 | 返回，不挂起 | warn `MemOS session flush timed out: queued writes unconfirmed` | pendingWrites 保留 |
| 卸载超时 | 返回 | warn 剩余 pending 数 | — |
| 插件卸载 | 停止接收、取消搜索、有界排空 | 同上 | — |
