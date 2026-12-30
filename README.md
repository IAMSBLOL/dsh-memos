# dsh-memos — MemOS 云记忆（DeepSeek Harness 0.4 插件）

`@local/dsh-memos` 是面向 DeepSeek Harness（DSH）`0.4.0-rc` 的 MemOS 云记忆插件：在每一轮对话首次请求模型之前，它从 MemOS 召回与当前问题相关的记忆并附为只读上下文；回合完成后，在后台把这一轮的对话写回 MemOS。它由旧插件 `@memtensor/memos-cloud-dsh-plugin@0.1.3`（面向 DSH 0.1–0.3）重构而来，去掉了私有 workspace 依赖和旧宿主专属 API，Memory 调用全部 **fail-open**（失败只告警，不阻塞模型）。

需求、迁移决策、架构、配置、UI 与测试文档都在 [`src/docs/`](src/docs/README.md)，建议从 [`src/docs/01-requirements.md`](src/docs/01-requirements.md) 与 [`src/docs/02-migration-analysis.md`](src/docs/02-migration-analysis.md) 读起。

## 功能

| 能力 | 行为 |
| --- | --- |
| 召回（`agent/pre-step`，`{ prepend: true }`） | 仅在每回合第 1 步且决策为 `enter` 时执行；从最后一条直接用户消息中取出问题文本（可加 `queryPrefix`、按 `maxQueryChars` 截断），调用 `POST {baseURL}/search/memory`，把结果投影成 `<memos-recall>` 包裹的 JSON，作为 `source.kind = 'plugin:memos-cloud'` 的用户消息插到该条用户消息之前。空结果、未配置 Key、已中止或失败都不改决策。 |
| 写回（`session/event`） | 仅处理 `turn/end` 且 `reason.kind === 'completed'`；按 `capture.ts` 规则采集本回合的消息（可跳过 assistant、可选工具记忆、按 `maxMessageChars` 截断），调用 `POST {baseURL}/add/message`。同一 Session 的写入串行、跨 Session 并行，同一回合只入队一次。 |
| 卸载与排空 | `session/flush` 会在预算内等待该 Session 的队列；插件卸载（`ctx.effect` 清理）时停止接收新事件、取消在途请求、在预算内排空并告警未确认的写入。 |
| 配置 | 原生 Schemastery `Config`（字段名、默认值、语义与旧插件一致）；`RuntimeConfig` 标记 `volatile: true`，生命周期通过 `configSnapshot()` 活读取当前配置。`internal/config` 瀑布保留跨字段校验。 |
| Client | 在 `conversation.composer.dock` 挂一个「MemOS」按钮，展开后是一张中英双语的说明卡片（跟随 DSH 语言切换，使用 `--dsw-alias-*` 主题 token，不加载第三方模块）。v1 的卡片只展示说明文案，不展示实时状态。 |
| 失败安全 | 所有 MemOS 网络调用都有超时、可中止、有限重试；错误按 `config/search/add` 分区只告警一次；日志记录在 `memos-cloud` 命名空间。 |

## 环境与构建

- DSH `^0.4.0-rc.1`（离线契约检查基于 `0.4.0-rc.1` 的运行期 API；尚未在真实 DSH 实例中加载验证，见“实机冒烟”）
- 本机 Node `v26.13.1`、pnpm `9.15.1`
- 运行时唯一依赖 `@deepseek-ai/schemastery ~3.21.0`；Host 不静态导入任何 `@deepseek-ai/dsh-*` 包，所需宿主对象通过 `src/sdk-runtime.ts` 在调用时懒加载，缺失时走本地回退
- `dist/` 不随仓库提交，安装前先构建

```bash
pnpm install
pnpm build       # tsdown → dist/index.js（ESM，Node 22 目标）；vite build → dist/client.js（含宿主模块加载器外壳）
pnpm typecheck   # tsc --noEmit，覆盖 src/ 与 tests/
pnpm test        # vitest run，离线单元测试（live 契约测试默认跳过，仅当设置 MEMOS_API_KEY 等环境变量时运行）
pnpm check       # typecheck + 两次构建 + scripts/check.mjs 静态与契约自检
pnpm dev         # 本地预览页（仅开发用，模拟 locale/slots 服务，不连接 DSH）
```

`pnpm check` 先做类型检查、Host/Client 构建，再运行 [`scripts/check.mjs`](scripts/check.mjs) 的 11 个检查组：manifest / typescript / vite / exports & files / syntax / patch / metadata / artwork / host contract / client contract / repository。

## 目录

```text
dsh-memos/
├─ package.json / cordis.patch.yml / tsconfig.json / tsdown.config.ts / vite.config.ts
├─ index.html                     # 仅 pnpm dev 预览页入口
├─ icon.svg / LICENSE / LICENSE-NOTE.md / README.md
├─ locale/en.json, zh.json        # 插件管理页元数据（title/description/detail）
├─ docs/DETAIL.md, DETAIL.zh.md, preview.svg
├─ scripts/check.mjs              # 自检脚本
├─ src/
│  ├─ index.ts                    # Host 入口：name='dsh-memos'、Config、apply
│  ├─ lifecycle.ts / lifecycle-types.ts  # 生命周期、状态快照、依赖注入
│  ├─ config.ts / config-validation.ts   # Schemastery 配置与规整、API Key 解析
│  ├─ payloads.ts / recall.ts / capture.ts / write-queue.ts
│  ├─ dsh-contracts.ts / dsh-llm-types.d.ts / sdk-runtime.ts  # 手写最小宿主契约与懒加载
│  ├─ client.tsx                  # Client 入口（slot 卡片）
│  ├─ App.tsx / main.tsx / App.css / index.css  # 本地预览壳
│  ├─ core/                       # 内联自 @memtensor/memos-cloud-plugin-core（Apache-2.0，见其 README）
│  └─ docs/                       # 需求/迁移/架构/配置/UI/测试文档
└─ tests/                         # vitest 用例与夹具
```

## 配置速览

完整字段表、约束与示例见 [`src/docs/04-configuration.md`](src/docs/04-configuration.md)。最常用的几项：

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `apiKey` | 无 | 字面密钥（Schemastery 标记为 secret），优先级最高；不要提交到版本库 |
| `apiKeyEnv` | `MEMOS_API_KEY` | 没有字面 `apiKey` 时，以该名字作为宿主凭据引用查找，再回退到启动环境变量 |
| `baseURL` | `https://memos.memtensor.cn/api/openmem/v1` | MemOS OpenAPI 基址，末尾斜杠会被去掉 |
| `userId` | `deepseek-harness-user` | 未设置时回退到环境变量 `MEMOS_USER_ID`，再回退默认值 |
| `recallEnabled` / `addEnabled` | `true` / `true` | 召回/写回总开关，热生效 |
| `includeSubagents` | `false` | 是否处理子代理会话 |
| `multiAgentMode` | `false` | 为 `true` 时按 Session 的 agent preset 生成 `agent_id` 并写入 `info` |
| `recallGlobal` | `true` | `true` 时不传 `conversation_id`；`false` 时传 `dsh:<sessionId>` |
| `asyncMode` | `true` | 写回异步模式；`false` 时使用 `syncAddTimeoutMs`（默认继承 `timeoutMs`） |
| `searchTimeoutMs` / `timeoutMs` | 5000 / 5000 | 召回超时上限 5000ms；`timeoutMs` 为写回超时基准（100–180000） |
| `tags` / `info` | `['deepseek-harness']` / `{}` | 默认标签；写回时 `info` 会合并 `integration`、`dsh_origin`、`dsh_tags`、`dsh_agent_preset` |

在 `cordis.patch.yml` 对应行的 `config:` 下配置；没有 Key 时插件照常激活，只是不发请求（fail-open）。

## 安装到 DSH

1. `pnpm install && pnpm build`，确认 `dist/index.js` 与 `dist/client.js` 存在。
2. 在插件管理页添加本地插件，选择本仓库绝对路径（或让 Agent 用 `plugin_manager` 的 `install_bundle`，目标写绝对路径）。`cordis.patch.yml` 会插入 `id: dsh-memos`、`name: '@local/dsh-memos'` 一行；它**不会**接管旧插件的 `memos-cloud` 行，两者不要同时启用。
3. 在插件管理页启用 **MemOS Memory**（中文 **MemOS 云记忆**），按需填写配置并重启/刷新插件。
4. 打开任意会话：输入框下方出现「MemOS」胶囊按钮，点击展开/收起说明卡片。真正的召回与写回发生在模型请求与回合结束时，可在 host 日志中按 `memos-cloud` 命名空间查看告警。

从旧插件迁移：旧行 `memos-cloud` 及其 `settings.yaml` 不会自动迁移（见 [`02-migration-analysis.md`](src/docs/02-migration-analysis.md) M-10）。把旧 `config:` 字段按同名复制到 `dsh-memos` 行即可；旧版 Settings 表单写入 `settings.yaml` 的值需手工搬到新行。

## 实机冒烟

> 详细步骤、桩服务协议与断言见 [`src/docs/06-test-plan.md`](src/docs/06-test-plan.md) §6。以下记录本次重构在本机的实际验证结果；未验证的项在下文如实标注。

**已验证（离线，无需 Key）**

- `pnpm check`：11 组检查全部通过，包括 Host 契约（加载 `dist/index.js`，校验 `name`/`inject`/`Config`/`apply`，用假 `ctx` 验证注册 3 个事件监听与 `internal/config` 验证器、`pre-step` 带 `{ prepend: true }`、卸载清理）与 Client 契约（模块 id、仅从宿主模块表取 `react` 与 `react/jsx-runtime`、双语字典同 key、slot 注册与清理）。
- `pnpm test`：10 个测试文件 174 passed / 4 skipped（live），覆盖配置、采集、载荷、召回、生命周期，以及 core 的客户端、载荷、过滤、投影。

**仍需人工确认（依赖真实 DSH 会话与 MemOS 服务）**

- 把本包加载进 DSH 实例（优先隔离 profile）并确认激活日志无错误、插件设置页出现 `dsh-memos` 配置行——本轮未改动任何 profile，未执行；
- 真实会话里召回消息进入模型上下文、`turn/end completed` 后写回入队、多回合不重复；
- 配置真实 `apiKey`/`apiKeyEnv` 后对 MemOS 生产或桩服务的端到端请求；
- 明暗主题与不同宽度下的卡片外观（`pnpm dev` 预览只近似，真实主题 token 由 DSH 提供）。

## 已知限制

- v1 的 Client 卡片是信息性的，不展示实时状态（`recallsInjected`、`pendingWrites` 等可通过 `installMemosLifecycle` 返回的 `controller.status()` 读取，但未接入 Client 通道）。
- 不自动迁移旧 `settings.yaml`；旧行的历史配置需手工复制。
- 宿主契约是手写的最小结构类型，不随 `@deepseek-ai/*` 版本自动更新；升级 DSH 后需回归 `pnpm check` 与实机冒烟。
- 只处理 Web 客户端（`dsh.client.platform = web`）；Host 侧事件逻辑与客户端无关。
- 召回仅针对“最后一条直接用户消息”，且只在每回合第 1 步触发；插件自己注入的召回消息不会被当成用户问题。

## 许可

Apache License 2.0，全文见 [`LICENSE`](LICENSE)。来源与修改说明见 [`LICENSE-NOTE.md`](LICENSE-NOTE.md) 与 [`src/core/README.md`](src/core/README.md)。旧插件 `package.json` 的 `"license": "MIT"` 与其 `LICENSE` 文件不一致，以 Apache-2.0 为准。
