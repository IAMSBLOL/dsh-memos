# 02 · 旧插件扫描结论与 DSH 0.4 迁移分析

> 版本：v0.2（实现后回填）· 2026-12-30
> 扫描对象：`D:\2026\MemOS-Cloud-OpenClaw-Plugin\packages\dsh`（`@memtensor/memos-cloud-dsh-plugin@0.1.3`）及其私有依赖 `packages\core`
> 对照环境：DeepSeek Harness 0.4.0-rc.1 运行期 + 模板仓库 `D:\2026\dsh-memos`

## 1. 旧包文件清单与职责

| 文件 | 行数/大小 | 职责 |
| --- | --- | --- |
| `src/host/index.ts` | 21 行 | 导出 `name='memos-cloud'`、`inject=['agents','sessions']`、`RuntimeConfig as Config`、`apply`（调用 `installMemosLifecycle`）、再导出 core 类型 |
| `src/host/config.ts` | 247 行 | 配置类型与 schemastery schema、volatile 包装 `RuntimeConfig`、`configSnapshot`、`normalizeConfig`、`resolveApiKey` |
| `src/config-validation.ts` | 79 行 | 字符串/整数/列表/`filter`/`info` 校验与规整、环境变量读取、密钥判空 |
| `src/host/lifecycle.ts` | 347 行 | 生命周期核心：事件接线、召回、写回入队、flush、卸载、旧配置迁移触发 |
| `src/host/lifecycle-types.ts` | 34 行 | 可注入依赖与控制器接口（`clientFactory`/`logger`/`platform`/`shutdownTimeoutMs` 等） |
| `src/host/capture.ts` | 197 行 | 从会话事件快照采集一个回合的消息（含 v3/v4 工具结果兼容） |
| `src/host/recall.ts` | 67 行 | 提取直接用户查询、构造召回消息、在直接用户消息前插入；`declare module '@deepseek-ai/dsh-llm'` 声明消息来源 |
| `src/host/payloads.ts` | 117 行 | 构造 `/search/memory` 与 `/add/message` 请求（会话 id、来源、filter、info） |
| `src/host/write-queue.ts` | 41 行 | 按会话串行队列与超时预算、`drain` |
| `src/host/sdk-runtime.ts` | 26 行 | `createRequire(import.meta.url)` 懒加载 `dsh-credentials`、`dsh-launch-environment`、`dsh-llm`、`dsh-session` |
| `src/settings-compat.ts` | 约 230 行 | 仅旧宿主（无 0.4 Settings 投影）需要的 `settings.yaml` 迁移（`prepareLegacyMigration`） |
| `tests/*.spec.ts` | 10 个 spec | capture、config、filter、lifecycle、loader-composition、memos-client、memos-cloud.contract、payloads、preset-isolation、recall、settings-compat |
| `tests/fixtures/*` | 6 个 | session 夹具、migration-worker、设置探针、host/live 探针 |
| `scripts/*.mjs` | 5 个 | check-sdk、host-cli、host-smoke、live-regression、profile-smoke、standalone-smoke |
| 私有 core `src/*.ts` | 9 个文件，约 29 KB | `filter`(8.6K)、`memos-client`(7.7K)、`memos-errors`、`memos-response`、`payloads`、`recall-projection`、`serialization`、`types`、`index` |
| `README.zh.md` / `README.md` | — | 配置说明、工作原理、兼容性矩阵（源码支持 0.1.0-rc.6 ~ 0.3.x）、安全隐私、测试命令 |

旧包 `engines.dsh = ">=0.1.0-rc.6 <0.4.0-0"`，`dependencies` 为 `@deepseek-ai/schemastery ~3.18.5`、`yaml ^2.8.1`，其余 DSH 包均为可选 peer（`0.1.0-rc.6 || … || 0.3.0-0`）。`LICENSE` 文件为 Apache-2.0，但 `package.json` 写的是 `"license": "MIT"`（不一致，以 LICENSE 文件为准）。

## 2. 旧插件关键行为事实（实现必须保持）

1. **事件**：`ctx.on('agent/pre-step', handlePreStep, { prepend: true })`、`ctx.on('session/event', handleSessionEvent)`、`ctx.on('session/flush', async (session) => …)`。
2. **召回**：先 `await next()`；`payload.step === 1 && decision.kind === 'enter'` 才继续；取 `decision.messages` 中 `source.kind === 'user'` 的文本，`queryPrefix` 前缀 + `truncateUnicode(…, maxQueryChars)`；`searchTimeoutMs` 超时用独立 `AbortController` 与 `Promise.race` 约束整个召回；结果 `projectRecall` 后以 `createUserMessage({ source:{kind:'plugin:memos-cloud', form:'recall'}, content:[{type:'text',text}] })` 插入到首条直接用户消息前。
3. **写回**：`session/event` 中 `event.type==='turn/end' && event.data.reason.kind==='completed'`；`processedTurns` 幂等；`readSessionEvents(session)` 优先 `snapshotEvents()`；`captureTurn(events, event.seq, { includeAssistant, includeToolMemory, maxMessageChars })`；入队异步调用 `client.add`。
4. **队列**：`SessionWriteQueue` 按 session 串行、跨 session 并行；任务预算 `addTimeoutMs*(addRetries+1) + 100*addRetries*(addRetries+1)/2 + 1000`；`session/flush` 只等待当前会话并有界（默认 `max(15000, 预算)`）。
5. **多 agent**：`agentPresetOf(ctx, session)` 优先 `ctx.get('agentPresets').presetForSession(session)`（返回 `null` 即视为无预设，不回退旧值）；兼容路径查 `sessionProjections.stateOf(session,'agentPreset')`；再回退 `session.header.agentPreset`。`multiAgentMode` 下 `agent_id` 取预设，否则取 `config.agentId`。
6. **配置**：`RuntimeConfig = z({ type:'object', dict: Config.dict!, meta: { ...Config.meta, volatile: true } })`；`configSnapshot` 兼容活引用；`normalizeConfig` 做所有范围与交叉校验；`filter` 与 `agent_id` 注入用 `buildEffectiveFilter/validateFilter`，多 agent 用两个哨兵 id 检查用户 filter 不含固定 `agent_id`。
7. **凭据**：`resolveApiKey`：显式 `apiKey`（不 trim 值）→ `credentials.resolve(hostSdk.credentials.credentialRef(config.apiKeyEnv))` → `launchEnvironmentOf(ctx).get(apiKeyEnv)?.value`。
8. **设置**：旧宿主有 `settings.register` 时注册 `memos-cloud` 命名空间并 `current = () => scope.get()`；无 `register` 时（新宿主）走 `prepareLegacyMigration(ctx)`。另挂 `internal/config` 校验瀑布（`this === ctx.fiber || fiberOrInput === ctx.fiber`）。
9. **错误**：`warnOnce(area, error)` 按 `area:安全描述` 去重；`errorDescription` 仅暴露配置错误与 `MemosClientError.message`，其余 `'unexpected failure'`；告警文本 `MemOS ${area} skipped: ${detail}`。
10. **卸载**：`ctx.effect(() => async () => { accepting=false; 取消订阅; abort(lifecycle/migration); await boundedWait(drain(), …); abort(writeLifecycle) })`，effect 标签 `'memos-cloud lifecycle'`。

旧插件确实已经在代码里**预适配了 0.4 的部分变化**（对象形式的 `ctx.on` 选项、活配置支持、`settings.register` 缺失分支、`presetForSession` 优先、`snapshotEvents` 兼容），但其 `engines`、来源类型声明位置、Settings 注册假设与私有 core 依赖仍指向 0.1–0.3。

## 3. DSH 0.4.0-rc.1 运行期事实

| 项 | 事实（来源） |
| --- | --- |
| 版本 / 环境 | `Runtime.getVersion = 0.4.0-rc.1`；`DSH_PROFILE=desktop`；`DSH_HOME=C:\Users\17353\.dsh`；`DSH_NODE_EXECUTABLE` 为 DSH 可执行文件；Node 引擎 `^24.22.3 \|\| >=26.13.1` |
| `agent/pre-step` | waterfall；签名 `(this: Scoped<Agent>, payload: { agent, messages: UserMessage[], turn, step, signal, modelSelection }, next: () => Promise<PreStepDecision>) => Promise<PreStepDecision>` |
| `session/event` | emit；`(this: Scoped<Session>, session: Session, event: SessionEvent)`，描述为“post-commit append feed” |
| `session/flush` | parallel；`(this: Scoped<Session>, session: Session) => Promise<void> \| void`，描述为“awaited parallel durability checkpoint” |
| `agentPresets.presetForSession(session)` | 存在，返回 `string \| null` |
| `credentials` | `resolve(ref)`、`describe`、`set`、`unset`、`readRecord`、`modifyRecord`、`deleteRecord` 等 |
| `configEditor` | `entries()`、`configuration()`、`edit(entry, (current, inherited) => …)`、`editRow`、`insert`、`remove` |
| `settings` | **只有** `configure({auto?}, owner)`、`prepareDocument()`、`describe()`、`update(ns, patch, rev?)`、`replace(ns, sec, rev?)`、`mutate(ns, ops, rev?)`、**没有 `register`** |
| `sessionProjections` | `register(definition)`（含 `wire` 必填重载）、`getProjections(...)`、`getProjectionsFromCache(...)`、`onChanged`、`onEventChanged`；**没有 `stateOf`** |
| `tools` | `register / include / restrict / get / getAll / setRoot / setHosts / execute / guard / checkGuards` |
| 官方升级指南相关条目 | 0.4.0-alpha.3：`Declare LLM map entries on @deepseek-ai/dsh-llm/types`；0.4.0-alpha.1：Cordis 监听选项改为 EventOptions 对象（boolean prepend 移除）、关联服务键改用 `:`、workspace 环境化；0.3.0-rc.4：`agent/request-finish` 取代 `agent/request-error`、credentials 条目启动必需；0.3.0-rc.2：`session.fork` 去掉 origin；0.3.0-rc.1：cua 内置 |
| 模板 manifest | `main: ./dist/index.js`、`exports` 有 `.`、`./client`、`./package.json`、`./locale/*.json`、`./icon`；`dsh.bundle.patch: ./cordis.patch.yml`；`dsh.client: { platform:'web', immediately:true, inject:['@deepseek-ai/dsh-client-ui-conversation'] }`；`engines.dsh: ^0.4.0-rc.1` |
| 模板事件 API 约定 | Host 插件导出 `apply(ctx, config)` + `Config`；资源用 `ctx.effect`/`ctx.on` 并清理；`agent/pre-step` 不拥有决策必须 `return next()`，改写要 spread；session 派生状态走 `ctx.sessionProjections`（带 `wire`）而不是扫描 `session/event`；不要 append 新 type 的 session event |

## 4. 逐项差距与迁移决策

| # | 议题 | 旧实现 | 0.4 事实 | 新方案（决策） |
| --- | --- | --- | --- | --- |
| M-01 | 包身份与行 id | 包 `@memtensor/memos-cloud-dsh-plugin`，行 id `memos-cloud`，`name='memos-cloud'` | 模板行 id 为 `dsh-memos`；发布包名可独立变更 | 包名为 `@iamsb/dsh-memos`，行 id 沿用 `dsh-memos`；不自动接管旧 `memos-cloud` 行（Q-01） |
| M-02 | 来源类型声明 | `declare module '@deepseek-ai/dsh-llm' { interface MessageSourceMap { … } }` | 必须声明在 `@deepseek-ai/dsh-llm/types` | 改为在本地类型垫片中对 `@deepseek-ai/dsh-llm/types` 的 `MessageSourceMap` 声明 `'plugin:memos-cloud'`；运行时来源字符串不变（`plugin:memos-cloud`，保持宿主 v3→v4 迁移可识别） |
| M-03 | 设置注册 | 旧宿主 `settings.register('memos-cloud', schema, { base, validate })`；新宿主走迁移 | 0.4 `settings` 无 `register`；Config 由宿主投影 | 删除 `settings.register` 路径与 `internal/config` 可选挂接（如 0.4 仍支持则保留）；配置命名空间随插件行 id（`dsh-memos`）由宿主管理 |
| M-04 | 配置模型 | `RuntimeConfig` volatile 包装 + `configSnapshot` + `normalizeConfig` | 模板依赖 `@deepseek-ai/schemastery ~3.21.0`（旧 ~3.18.5） | 保留 volatile 包装与 `configSnapshot`；确认 `role('secret')`/`role('credential-ref')`/`meta` 在 3.21 可用；字段不变 |
| M-05 | 事件监听选项 | 已是 `{ prepend: true }` | boolean 短写已移除 | 保持对象形式 |
| M-06 | 私有的 core 依赖 | `@memtensor/memos-cloud-plugin-core`（workspace，private） | 新包需独立发布 | 复制 9 个源文件到 `src/host/core/` 并改相对导入；保持行为不变；保留 Apache-2.0 来源说明 |
| M-07 | DSH 运行时包加载 | `createRequire` 懒加载 4 个 `@deepseek-ai/dsh-*` 包 | 模板不引入 DSH 类型/运行时依赖；0.4 包内部结构可能变化 | 保留 `sdk-runtime.ts` 懒加载模式与最小契约；实现期验证 0.4 导出（见 §5）；失败时优先无依赖回退（如 `process.env`）并记录 |
| M-08 | 预设读取 | `agentPresets.presetForSession` 优先；兼容 `sessionProjections.stateOf` | `presetForSession` 存在；`sessionProjections` 无 `stateOf` | 保留 `presetForSession` 优先与 `session.header.agentPreset` 回退，删除 `stateOf` 兼容分支 |
| M-09 | 会话事件读取 | `snapshotEvents()` 优先，回退 `session.events` | 0.4 为不可变快照 | 保留双路径（均无害） |
| M-10 | 旧配置自动迁移 | `settings-compat.ts`（`settings.yaml`、`profileContext`、`configEditor`、`yaml` 依赖） | 只有就地升级旧用户才需要 | v1 不移植（删除该文件与 `yaml` 依赖），列为 Q-02/P2；README 说明手工迁移方法 |
| M-11 | 插件 `inject` | `['agents','sessions']` | 需要验证 0.4 服务键与可选性；`apply` 只依赖事件 | 改为 `[]` 或不声明 inject（若 verify 发现事件不依赖 inject）；用 `ctx.get` 读可选服务。**实现期确认** |
| M-12 | 测试 | vitest + 依赖 DSH 包与 core 的夹具 | 模板无测试运行器 | 新增 vitest 与本地夹具；移植 capture/config/filter/lifecycle/payloads/recall 等纯逻辑测试；不移植 host/profile/standalone/live smoke 脚本（改为 06 的手工步骤） |
| M-13 | Client | 无 Client | 模板有演示卡片（模拟 `Memos is ready`） | 改为真实只读状态卡（见 05）；数据通道优先 `sessionProjections` 的 `wire`；实现期确认 Client 读取 API |
| M-14 | 演示工具 | 无 | 模板有 `memos_ping` 工具与 `greeting` 配置 | 删除；`Config` 换成 MemOS 配置；`src/preview/App.tsx` 预览改 mock 状态 |
| M-15 | 许可 | LICENSE=Apache-2.0，package.json 写 MIT | 模板为 UNLICENSED | 新包 `license: Apache-2.0`，根目录放 Apache-2.0 LICENSE 与来源说明；README 注明旧包字段不一致 |
| M-16 | 状态观测 | 仅在日志告警 | 0.4 有 `sessionProjections.register({wire})` | 新增 `src/status.ts`：内存态 `MemosStatusSnapshot`（配置摘要 + 最近召回/写回），通过 0.4 投影 wire 或 Remote 暴露给 Client（实现期按 0.4 Client API 验证后定型） |

## 5. 待运行时确认清单（实现阶段逐项验证并记录结果）

| # | 待确认 | 验证方式 | 失败时回退 |
| --- | --- | --- | --- |
| V-01 | 0.4 中存在 `@deepseek-ai/dsh-credentials`、`@deepseek-ai/dsh-launch-environment`、`@deepseek-ai/dsh-llm`、`@deepseek-ai/dsh-session` 且导出 `credentialRef`、`launchEnvironmentOf`、`createUserMessage`、`isAppendSurfaceEvent` | 在 DSH 安装目录/宿主运行时查看实际导出；加载冒烟 | 凭据/启动环境缺省回退 `process.env`；召回消息手动构造等价结构；追加面判定按事件类型直接实现并在 02 记录 |
| V-02 | `@deepseek-ai/dsh-llm/types` 的消息来源声明在“不装 DSH 类型包”的构建中如何落地 | 构建 + `tsc`；查看 0.4 类型定义 | 本地垫片声明模块并做类型断言，保持运行时字符串 |
| V-03 | schemastery ~3.21 是否支持 `role('secret')`/`role('credential-ref')` 与 `meta.volatile`，以及 0.4 是否真的传活配置引用 | 单测 + 实机 Settings | 不行则退回普通对象配置并每次从 `entry` 读取 |
| V-04 | 0.4 的 `agentPresets.presetForSession` 在 `ctx.get('agentPresets')` 上的存在性与返回 | 单测 + 实机日志 | 回退 `session.header.agentPreset` |
| V-05 | Client 读取 Host 状态的官方通道（`sessionProjections` wire 的 Client API，或 `ctx.remote` 自定义服务） | 查阅 0.4 Client 包/文档；在桌面 GUI 验证 | 若不适用：Client 仅显示“在 DSH 设置中配置 MemOS”的中性卡片（不伪造状态），Host 状态写入日志 |
| V-06 | 插件 `inject` 在 0.4 中是否需要声明、缺失服务时的激活行为 | 实机加载 | 不声明 inject 或仅声明必有服务 |
| V-07 | 安装/加载方式：模板行是否已注册到当前 profile；本地包如何被 desktop 识别 | 查 `~/.dsh/profiles/desktop` 与 DSH 插件目录约定 | 用隔离 profile 做冒烟，不触碰用户 profile |
| V-08 | `session/event` 的 `event` 对象是否与 0.4 类型一致（`turn/end.data.reason`、`turn/start.data.turn`、`user/message.data.source`、`tool/result.data.message`） | 实机触发一轮对话并记录事件（脱敏） | 按实际形状适配 capture/lifecycle 并更新测试夹具 |

## 6. 风险

| 风险 | 影响 | 缓解 |
| --- | --- | --- |
| 0.4.0-rc.1 为预览版，API 仍可能变化 | 适配点失效 | 所有 0.4 相关读取都走最小契约 + 特性检测 + 回退；不把 0.4 私有细节写死在业务逻辑里 |
| 宿主共享模块加载方式（`createRequire`）在新包打包产物中不可用 | 凭据/环境读取失败 | 逐步降级到 `ctx` 服务与 `process.env`；单元测试覆盖降级路径 |
| Client 数据通道不确定 | 状态卡可能只能显示静态信息 | 先做 Host 状态模型；Client 采用特性检测，降级为中性文案；不伪造状态 |
| 内联 core 后与上游漂移 | 行为差异 | 保留文件边界与来源注释；移植 core 测试；后续可改回依赖发布版 core |
| 把插件装进正在使用的 desktop profile 造成污染 | 影响用户会话 | 默认只在隔离 profile/临时目录做冒烟（Q-04） |

## 7. 实现结果（2026-12-30 回填）

实现与离线验证均已完成（`pnpm typecheck`、`pnpm test` 201 passed / 4 skipped live、`pnpm build`、`pnpm check` 11 组全部通过）；并在隔离 profile 的真实 DSH 0.4.0-rc.1 Web 实例中完成设置页 GUI 冒烟（v0.3 时还验证了会话 dock，见 06 §6；desktop profile 未改动，桩服务召回/写入协议冒烟仍未执行）。v0.3（2026-12-30）新增设置页：`settings.section` 提供 API Key 与 Base URL 两项，控制器在 `src/client/settings-model.ts`，详见 05 与 01 FR-15；v0.4 按用户要求移除 composer dock 卡片与「打开设置」按钮，Client 只保留设置页。

| 项 | 实现结果 |
| --- | --- |
| M-03 / `internal/config` | 保留了 `ctx.on('internal/config', …)` 验证器（与 `this === ctx.fiber` 匹配时调用 `normalizeConfig` 并 `return value`），不依赖其存在；未移植 `settings.register` 与 `settings.yaml` 迁移 |
| M-11 / `inject` | 新插件 `export const inject = []`；`agentPresets`、`credentials`、`launchEnvironment` 经 `ctx.get` 可选读取 |
| M-12 / 测试 | vitest 4；11 个 spec 文件（见 06 §4），无任何 `@deepseek-ai/*` 运行时导入；`tests/host/memos-cloud.contract.spec.ts` 为 live 契约（默认 skip） |
| M-13 / Client | 未找到 Client 侧投影读取 API（`sessionProjections` 服务仅 `register`/`getProjections*`/`onChanged` 等，无 `stateOf`，也无旧 `wire.view` 客户端读取入口）；v0.3 提供设置页管理 API Key 与 Base URL（宿主配置/凭据服务，见 05），不显示实时运行状态；v0.4 按用户要求移除了会话输入框下方的说明卡片（composer dock）与「打开设置」按钮，只保留设置页 |
| M-16 / 状态观测 | 状态快照在 `src/host/lifecycle.ts` 内维护并由控制器的 `status()` 返回（未单独建 `src/status.ts`）；不注册 session projection，不新增 session 事件 |
| 契约文件 | `src/host/dsh-contracts.ts`（运行时仅常量 + 全部 `interface`/`type`）与 `src/host/dsh-llm-types.d.ts`（`declare module '@deepseek-ai/dsh-llm/types'`）；未使用 `dsh-contracts.d.ts` 文件名 |
| 包产物 | `dist/index.js`、`dist/client.js`、`dist/client.js.map`；`locale/*.json`、`icon.svg`、`docs/*` 不在 `dist` 内，由 `exports`/`files` 直接指向包根 |
| 无 DSH 环境时的回退 | `hostSdk` 动态 `createRequire` 解析失败时：`createUserMessage` 手动构造 `{ role:'user', source, content }`；`isAppendSurfaceEvent` 读 `event.surfaceOp`（`undefined`/`'append'` 视为追加面）；`credentialRef`/`launchEnvironmentOf` 缺失时走 `process.env` 等回退 |

### 7.1 V 项回填

| # | 离线结论 | 实机状态 |
| --- | --- | --- |
| V-01 | 调用点均有本地回退且被单测覆盖；宿主共享模块解析在离线环境不可用 | 待实机确认 `createRequire` 在桌面宿主内能否解析 `@deepseek-ai/dsh-*` |
| V-02 | `src/host/dsh-llm-types.d.ts` 已就位，`tsc --noEmit` 通过 | 待实机确认消息来源不被拒绝 |
| V-03 | `Config` 的 `~standard.validate` 默认/非法值用例通过（check 的 host contract 组）；`volatile` 包装单测通过；设置页控制器 27 用例与预览 15 步 QA 通过；隔离 DSH 0.4.0-rc.1 Web 实例实测设置导航/设置页渲染、保存（baseURL 写入 `cordis.patch.yml`、API Key 写入宿主凭据库）与清除密钥（v0.3 时还验证了 dock「打开设置」跳转） | 保存后插件配置热更新未单独观测；桌面 profile 未实测；v0.4 移除 dock 后未重跑真实 GUI |
| V-04 | 实现了 `presetForSession` 优先、`null` 不回退 header；无 `sessionProjections.stateOf` 调用 | 待实机确认返回值 |
| V-05 | 已确认无 Client 侧投影读取 API；v0.4 起 Client 仅提供设置页，不展示实时状态也不伪造状态 | P2 再评估 |
| V-06 | 新插件 `inject = []`，不声明服务依赖 | 待实机确认激活日志无缺失服务告警 |
| V-07 | 未执行；desktop profile 位于 `C:\Users\17353\.dsh\profiles\desktop`，未改动 | 待执行（隔离 profile 优先） |
| V-08 | 事件形状按旧代码读取（`turn/end.data.reason.kind` 等），lifecycle 单测用同形夹具 | 待实机触发一轮对话确认 |
