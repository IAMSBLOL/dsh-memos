# dsh-memos — MemOS 云记忆（DeepSeek Harness 0.4 插件）

`@local/dsh-memos` 是面向 DeepSeek Harness（DSH）`0.4.0-rc` 的 MemOS 云记忆插件：在每一轮对话首次请求模型之前，它从 MemOS 召回与当前问题相关的记忆并附为只读上下文；回合完成后，在后台把这一轮的对话写回 MemOS。它由旧插件 `@memtensor/memos-cloud-dsh-plugin@0.1.3`（面向 DSH 0.1–0.3）重构而来，去掉了私有 workspace 依赖和旧宿主专属 API，Memory 调用全部 **fail-open**（失败只告警，不阻塞模型）。

需求、迁移决策、架构、配置、UI 与测试文档都在 [`docs/development/`](docs/development/README.md)，建议从 [`docs/development/01-requirements.md`](docs/development/01-requirements.md) 与 [`docs/development/02-migration-analysis.md`](docs/development/02-migration-analysis.md) 读起。根目录 [`docs/`](docs/DETAIL.md) 只保留插件页详情与预览图。

## 功能

| 能力 | 行为 |
| --- | --- |
| 召回（`agent/pre-step`，`{ prepend: true }`） | 仅在每回合第 1 步且决策为 `enter` 时执行；从最后一条直接用户消息中取出问题文本（可加 `queryPrefix`、按 `maxQueryChars` 截断），调用 `POST {baseURL}/search/memory`，把结果投影成 `<memos-recall>` 包裹的 JSON，作为 `source.kind = 'plugin:memos-cloud'` 的用户消息插到该条用户消息之前。空结果、未配置 Key、已中止或失败都不改决策。 |
| 写回（`session/event`） | 仅处理 `turn/end` 且 `reason.kind === 'completed'`；按 `capture.ts` 规则采集本回合的消息（可跳过 assistant、可选工具记忆、按 `maxMessageChars` 截断），调用 `POST {baseURL}/add/message`。同一 Session 的写入串行、跨 Session 并行，同一回合只入队一次。 |
| 卸载与排空 | `session/flush` 会在预算内等待该 Session 的队列；插件卸载（`ctx.effect` 清理）时停止接收新事件、取消在途请求、在预算内排空并告警未确认的写入。 |
| 配置 | 原生 Schemastery `Config`（字段名、默认值、语义与旧插件一致）；`RuntimeConfig` 标记 `volatile: true`，生命周期通过 `configSnapshot()` 活读取当前配置。`internal/config` 瀑布保留跨字段校验。**设置页**（`设置 → MemOS`）可保存/清除 API Key（写入宿主凭据库，只写不读）并修改 Base URL；其余字段与 `apiKeyEnv` 留在 `cordis.patch.yml`。 |
| Client | 通过 `settings.section` 注册 `设置 → MemOS 记忆` 设置页（中英双语，跟随 DSH 语言切换，使用 `--dsw-alias-*` 主题 token，不加载第三方模块）。按用户要求，v0.4 起**移除了会话输入框下方的 UI**（不再注册 `conversation.composer.dock`，也没有「打开设置」按钮）；设置页不展示实时运行状态。 |
| 失败安全 | 所有 MemOS 网络调用都有超时、可中止、有限重试；错误按 `config/search/add` 分区只告警一次；日志记录在 `memos-cloud` 命名空间。 |

## 环境与构建

- DSH `^0.4.0-rc.1`（离线契约检查基于 `0.4.0-rc.1` 的运行期 API；已在隔离 profile 的真实 DSH 0.4.0-rc.1 Web 实例中验证设置页，见“实机冒烟”；移除 dock 后的 v0.4 尚未在真实 DSH 中重新验证）
- 本机 Node `v26.13.1`、pnpm `9.15.1`
- 运行时唯一依赖 `@deepseek-ai/schemastery ~3.21.0`；Host 不静态导入任何 `@deepseek-ai/dsh-*` 包，所需宿主对象通过 `src/host/sdk-runtime.ts` 在调用时懒加载，缺失时走本地回退
- `dist/` 不随仓库提交，安装前先构建

```bash
pnpm install
pnpm build       # tsdown → dist/index.js（ESM，Node 22 目标）；vite build → dist/client.js（含宿主模块加载器外壳）
pnpm typecheck   # tsc --noEmit，覆盖 src/ 与 tests/
pnpm test        # vitest run，离线单元测试（live 契约测试默认跳过，仅当设置 MEMOS_API_KEY 等环境变量时运行）
pnpm check       # typecheck + 两次构建 + scripts/check.mjs 静态与契约自检
pnpm dev         # 本地预览页（仅开发用：src/preview/preview-host.ts 模拟 configForms/凭据/设置镜像等宿主服务，只渲染设置页，不连接 DSH）
```

`pnpm check` 先做类型检查、Host/Client 构建，再运行 [`scripts/check.mjs`](scripts/check.mjs) 的 11 个检查组：manifest / typescript / vite / exports & files / syntax / patch / metadata / artwork / host contract / client contract / repository。

## 目录

```text
dsh-memos/
├─ package.json / cordis.patch.yml / tsconfig.json / tsdown.config.ts / vite.config.ts
├─ index.html                     # 仅 pnpm dev 预览页入口
├─ icon.svg / LICENSE / LICENSE-NOTE.md / README.md
├─ locale/en.json, zh.json        # 插件管理页元数据（title/description/detail）
├─ docs/
│  ├─ DETAIL.md, DETAIL.zh.md, preview.svg   # 插件页详情与预览图
│  └─ development/               # 需求/迁移/架构/配置/UI/测试文档
├─ scripts/check.mjs              # 自检脚本
├─ src/
│  ├─ host/                       # Host 半边（Node）
│  │  ├─ index.ts                 # Host 入口：name='dsh-memos'、Config、apply
│  │  ├─ lifecycle.ts / lifecycle-types.ts  # 生命周期、状态快照、依赖注入
│  │  ├─ config.ts / config-validation.ts   # Schemastery 配置与规整、API Key 解析
│  │  ├─ capture.ts / recall.ts / payloads.ts / write-queue.ts
│  │  ├─ dsh-contracts.ts / dsh-llm-types.d.ts / sdk-runtime.ts  # 最小宿主契约与懒加载
│  │  └─ core/                    # 内联自 @memtensor/memos-cloud-plugin-core（Apache-2.0，见其 README）
│  ├─ client/                     # Client 半边（Web）
│  │  ├─ client.tsx               # Client 入口（settings.section 设置页 + 中英字典）
│  │  └─ settings-model.ts        # 设置页状态模型（草稿、校验、保存/冲突/清除、凭据状态）
│  ├─ shared/defaults.ts          # 默认凭据引用名 / Base URL / userId（Host 与 Client 共用）
│  └─ preview/                    # 仅 pnpm dev 本地预览
│     ├─ preview-host.ts          # 内存版 configForms / credentials / 设置镜像
│     └─ App.tsx / main.tsx / App.css / index.css / vite-env.d.ts
└─ tests/                         # vitest 用例与夹具（按 host / client 职能镜像 src）
   ├─ helpers.ts
   ├─ host/                       # Host 用例（含 core/ 协议核心用例与 live 契约测试）
   └─ client/                     # 客户端设置模型用例
```

## 配置速览

完整字段表、约束与示例见 [`docs/development/04-configuration.md`](docs/development/04-configuration.md)。最常用的几项：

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

**API Key** 与 **Base URL** 推荐在 DSH 的「设置 → MemOS」中配置：API Key 只写入宿主凭据库（引用名取 `apiKeyEnv`，默认 `MEMOS_API_KEY`），不写入配置文件、不回显；Base URL 修改后热生效。其余字段（含 `userId`、配额、相关度、过滤、标签、超时、重试与 `apiKeyEnv` 本身）仍在 `cordis.patch.yml` 对应行的 `config:` 下配置，详见 [`docs/development/04-configuration.md`](docs/development/04-configuration.md) §1.1。没有 Key 时插件照常激活，只是不发请求（fail-open）。

## 安装到 DSH

1. `pnpm install && pnpm build`，确认 `dist/index.js` 与 `dist/client.js` 存在。
2. 在插件管理页添加本地插件，选择本仓库绝对路径（或让 Agent 用 `plugin_manager` 的 `install_bundle`，目标写绝对路径）。`cordis.patch.yml` 会插入 `id: dsh-memos`、`name: '@local/dsh-memos'` 一行；它**不会**接管旧插件的 `memos-cloud` 行，两者不要同时启用。
3. 在插件管理页启用 **MemOS Memory**（中文 **MemOS 云记忆**），打开「设置 → MemOS」保存 API Key、按需修改 Base URL（其余字段在 `cordis.patch.yml` 中调整）。
4. 打开 DSH 的「设置 → MemOS 记忆」：保存 API Key、按需修改 Base URL。真正的召回与写回发生在模型请求与回合结束时，可在 host 日志中按 `memos-cloud` 命名空间查看告警。插件不会在会话输入框下方添加任何界面。

从旧插件迁移：旧行 `memos-cloud` 及其 `settings.yaml` 不会自动迁移（见 [`02-migration-analysis.md`](docs/development/02-migration-analysis.md) M-10）。把旧 `config:` 字段按同名复制到 `dsh-memos` 行即可；旧版 Settings 表单写入 `settings.yaml` 的值需手工搬到新行。

## 实机冒烟

> 详细步骤、桩服务协议与断言见 [`docs/development/06-test-plan.md`](docs/development/06-test-plan.md) §6。以下记录本次重构在本机的实际验证结果；未验证的项在下文如实标注。

**已验证（离线，无需 Key）**

- `pnpm check`：11 组检查全部通过，包括 Host 契约（加载 `dist/index.js`，校验 `name`/`inject`/`Config`/`apply`，用假 `ctx` 验证注册 3 个事件监听与 `internal/config` 验证器、`pre-step` 带 `{ prepend: true }`、卸载清理）与 Client 契约（模块 id、仅从宿主模块表取 `react` 与 `react/jsx-runtime`、`dsh.client.inject` 三项（locale / ui-settings / api-remotes）、双语字典同 key、所有字面量 `t()` 键存在、仅 `settings.section` 一个槽位的注册项（id `memos` / order 40 / label 函数 / locale `dsh-memos`）、不注册任何 dock 槽位、清理释放全部注册）。
- `pnpm test`：11 个测试文件 201 passed / 4 skipped（live），覆盖配置、采集、载荷、召回、生命周期、设置页控制器（`tests/client/settings-model.spec.ts`，27 个用例），以及 core 的客户端、载荷、过滤、投影。
- `pnpm dev` 本地预览：模拟宿主只渲染设置页（dock 已移除）；v0.3 阶段曾用 headless Chrome 对设置页做过 15 步交互 QA（输入、校验、保存、冲突重试、放弃更改、清除密钥、只读、字面 `apiKey`、环境变量来源、中英文与 390px 宽度，见 [`docs/development/05-ui-design.md`](docs/development/05-ui-design.md) §6；v0.4 只删除了 dock，设置页代码与控件未变）。

**已在真实 DSH 0.4.0-rc.1 中验证（隔离 profile，2026-12-30）**

- 使用独立 `DSH_HOME`（临时目录，profile 名 `web`，不触碰 `~/.dsh` 的 desktop profile），以 `link:` 安装本包并加入该 profile 的 `dsh.profile.bundles`，用真实无头 Chrome 驱动 Web GUI：设置对话框出现「MemOS 记忆」导航项，设置页在真实宿主主题排版下完整渲染（中英文两种语言）。打开路径：账号菜单 → 设置（或 `Ctrl+Alt+,`）→「MemOS 记忆」。
- 真实宿主中的保存流程：API Key 经宿主凭据服务写入凭据库（不进入配置文件、不回显），页面显示「已保存密钥（存储于宿主凭据库）。」与「清除已保存的密钥」；Base URL 经 `configForms.mutate` 写入隔离 profile 的 `cordis.patch.yml` 的 `dsh-memos.config.baseURL`（末尾斜杠被规范去除；出现「已在设置中覆盖」与「改用默认地址」）；清除密钥后回到「尚未配置 API Key。」并提示「已清除保存的密钥。」。
- 上述实测发生在 v0.3（当时还有 dock）；v0.4 按用户要求删除了 dock 与「打开设置」按钮，仅保留设置页，改动后已通过 `pnpm check`，但未在真实 DSH 中重新跑 GUI。若已打开的 DSH 窗口仍停在旧前端模块图，重新加载窗口（Ctrl+R）或重启应用即可看到新界面。本轮未在你的 desktop profile 中执行任何安装或重启操作。

**仍需人工确认（依赖真实 DSH 会话与 MemOS 服务）**

- 真实会话里召回消息进入模型上下文、`turn/end completed` 后写回入队、多回合不重复；
- 配置真实 `apiKey`/`apiKeyEnv` 后对 MemOS 生产或桩服务的端到端请求；
- 明暗主题与不同宽度下的设置页外观（真实 DSH 已目视检查浅色主题；深色与窄宽度仍以预览近似）；
- 你的桌面应用主窗口（本轮使用隔离 `DSH_HOME` 的 Web 实例验证，未改动 desktop profile）。

## 已知限制

- 设置页不展示实时状态（`recallsInjected`、`pendingWrites` 等可通过 `installMemosLifecycle` 返回的 `controller.status()` 读取，但未接入 Client 通道）。
- 不向会话输入框添加任何 UI（v0.4 移除了 composer dock 卡片、折叠胶囊与「打开设置」按钮）。
- 设置页只管理 API Key 与 Base URL；其余 29 个 `Config` 字段与 `apiKeyEnv` 只能在 `cordis.patch.yml` 中修改；不提供「测试连接」。Base URL 与密钥分属配置与凭据两个存储，不保证同一事务（见 [04-configuration.md](docs/development/04-configuration.md) §1.1）。
- 不自动迁移旧 `settings.yaml`；旧行的历史配置需手工复制。
- 宿主契约是手写的最小结构类型，不随 `@deepseek-ai/*` 版本自动更新；升级 DSH 后需回归 `pnpm check` 与实机冒烟。
- 只处理 Web 客户端（`dsh.client.platform = web`）；Host 侧事件逻辑与客户端无关。
- 召回仅针对“最后一条直接用户消息”，且只在每回合第 1 步触发；插件自己注入的召回消息不会被当成用户问题。

## 许可

Apache License 2.0，全文见 [`LICENSE`](LICENSE)。来源与修改说明见 [`LICENSE-NOTE.md`](LICENSE-NOTE.md) 与 [`src/host/core/README.md`](src/host/core/README.md)。旧插件 `package.json` 的 `"license": "MIT"` 与其 `LICENSE` 文件不一致，以 Apache-2.0 为准。
