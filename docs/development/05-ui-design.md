# 05 · Client 设计（设置页）

> 版本：v0.4（按用户要求移除会话输入框下方的 dock UI，仅保留设置页）· 2026-12-30
> 实现文件：`src/client/client.tsx`（内联字典与组件）、`src/client/settings-model.ts`（设置页状态模型，纯 TS）、`src/preview/preview-host.ts`（本地预览用的模拟宿主）、`src/preview/App.tsx`（本地预览壳）、`dist/client.js`（构建产物）。
> 变更记录：v0.2 的会话卡片是**纯信息性**的，不展示实时状态；v0.3 新增宿主设置页 `设置 → MemOS`（可编辑 **API Key** 与 **Base URL**，其余调优字段仍在 `cordis.patch.yml` 中配置），并在卡片上增加「打开设置」入口；v0.4 删除 `conversation.composer.dock` 槽位、折叠胶囊、说明卡片与「打开设置」按钮，Client 只注册 `settings.section`。实时状态快照（`installMemosLifecycle(...).status()`）仍然只存在于 Host，未接入 Client。

## 1. 宿主约束（0.4 · 模板约定）

- `src/client/client.tsx` 是 Client 入口，经 `dsh.client` 清单配置（`platform: web`、`immediately: true`、`inject: ['@deepseek-ai/dsh-client-locale', '@deepseek-ai/dsh-client-ui-settings', '@deepseek-ai/dsh-client-api-remotes']`）由宿主打包为 `dist/client.js`；模块 id 等于包名 `@iamsb/dsh-memos`。v0.4 起不再声明对 `@deepseek-ai/dsh-client-ui-conversation` 的依赖。
- 仅 `import 'react'` 与 `react/jsx-runtime`（由宿主模块表提供），不引入任何第三方运行时依赖，也不直接 import `@deepseek-ai/dsh-client-*` 运行时包（宿主类型以最小本地契约声明在 `src/client/client.tsx` / `src/client/settings-model.ts`）。
- **只**经 `ctx.slots.inject('settings.section', ...)` 注册设置分区；不注册 `conversation.composer.dock` 或任何会话/输入框槽位，不向输入框下方添加 UI。`ctx.locale` 注册 `dsh-memos` 命名空间；颜色、边框全部使用 `--dsw-alias-*` 主题 token 的内联样式。
- 设置页需要的宿主服务通过 `ctx.inject(['configForms', 'remote', 'remote:credentials'], (scope) => ...)` 可选注入：`configForms.get('dsh-memos')` 提供配置快照与 `mutate`，`configForms.describe()` 提供设置镜像（用于读取 `secrets` 中字面 `apiKey` 是否已设置），`remote.credentials` 提供 `describe / set / unset`。这些服务缺失或重启时只是不挂载设置页（插件其余部分照常运行）；`whileServed(['dsh-memos'], ...)` 保证只有宿主镜像里出现该命名空间时才注册分区。
- 卸载由宿主 fiber 负责：`ctx.effect(() => ctx.locale.register(...))`、`ctx.slots.inject`、`whileServed`、`remote.$on('credentials/reference-updated', ...)`、`scope.on('connection/reset', ...)` 的返回函数都会在插件卸载或服务撤销时执行（`scripts/check.mjs` 用假宿主验证）。

## 2. 组件结构与行为

```text
src/client/client.tsx          apply(ctx)：注册 en/zh 字典；可选注入内创建控制器并注册 settings.section
src/client/settings-model.ts   MemosSettingsController：草稿、校验、保存/冲突/清除/凭据状态（无 React、无 DOM，可单测）
src/preview/preview-host.ts    仅本地预览：内存版 configForms / 设置镜像 / credentials（无 settingsNavigation）
src/preview/App.tsx           本地预览壳（Vite dev）：只渲染设置页 + 模拟宿主开关 + 语言切换
src/preview/main.tsx          预览入口
```

### 2.1 设置页（`settings.section`）

- 槽位注册项：`{ name: 'settings.section', id: 'memos', order: 40, label: () => t('heading'), locale: 'dsh-memos' }`；由 `configForms.whileServed(['dsh-memos'], ...)` 包裹，出现「设置 → MemOS 记忆」导航项（位于「远程连接」与「打开配置文件」之间）。
- 页面头部：标题 `MemOS 记忆` + 说明“可在此保存 API Key，并按需修改服务地址；召回、同步、过滤与超时等调优参数仍在 cordis.patch.yml 中配置”。
- 语言切换：通过 `useSyncExternalStore` 订阅 `ctx.locale.subscribe` / `getSnapshot`，用 `ctx.locale.bind('dsh-memos')` 取当前语言文案，无需刷新页面。

| 区域 | 内容与行为 |
| --- | --- |
| API Key | 单行密码输入（`type="password"`、`autoComplete="new-password"`、不 spellcheck）。输入的是**待保存的新密钥**，初始为空，已保存密钥永不回显。下方状态行显示当前来源；已保存且可清除时出现「清除已保存的密钥」；输入非空即暂存（`keyStatePending`），点「保存」后才写入。占位文案随状态变化（未配置/字面 → `输入 MemOS API Key`；已保存/环境变量 → `输入新的 API Key 以替换当前密钥`）。提示行说明“密钥只保存在宿主凭据库中，不会写入配置文件，也不会回显”，并显示凭据引用名 `apiKeyEnv`（默认 `MEMOS_API_KEY`）。 |
| Base URL | 单行文本输入。未覆盖时显示为空、占位符为默认地址；已覆盖时显示当前覆盖值并带「已在设置中覆盖」徽标与「改用默认地址」快捷按钮（把草稿置空即回退默认）。提示行说明“留空使用默认地址；末尾的斜杠会自动去除”，并显示“当前生效地址”。 |
| 底部操作 | 「保存」（提交按钮，草稿干净/无效/只读/处理中时禁用）、「放弃更改」（丢弃草稿，不触发任何写入）、保存成功后的「已保存。」/ 清除成功后的「已清除保存的密钥。」提示。只读配置显示只读提示并禁用 Base URL；保存失败或冲突在表单底部以 `role="alert"` 显示原因，草稿保留。 |

**密钥状态模型**（`MemosSettingsController`）：

| 状态 | 条件 | 界面 |
| --- | --- | --- |
| `literal` | 设置镜像 `namespaces[].secrets` 中 `path: ['apiKey']` 且 `set: true` | 提示配置文件中直接写入了 `apiKey` 且优先级更高，需先从 `cordis.patch.yml` 移除；密钥输入与清除按钮禁用（Base URL 仍可编辑） |
| `loading` | 凭据状态尚未返回 | `正在读取密钥状态…` |
| `stored` | `describe` 返回 `configured: true` 且 `source === 'file'` | `已保存密钥（存储于宿主凭据库）。`；`writable` 时显示可用的清除按钮 |
| `environment` | `configured: true` 且 `source !== 'file'`（继承/进程环境等） | `此处未保存密钥，密钥由宿主环境提供。`；输入可用性由 `writable` 决定，不显示清除按钮 |
| `unconfigured` | `configured: false` | `尚未配置 API Key。` |
| `unavailable` | 凭据引用名非法或 `describe` 失败 | `暂时无法读取密钥状态。`；输入仍可尝试（失败时给出错误），隐藏清除按钮 |

- 凭据引用名 = 配置的 `apiKeyEnv`，缺省/空白时回退 `MEMOS_API_KEY`；`apiKeyEnv` 本身不在界面编辑。外部修改 `apiKeyEnv` 导致引用名变化时，控制器丢弃已输入的密钥草稿并重新 `describe`。收到 `credentials/reference-updated`（引用名匹配）或 `connection/reset` 事件时重新 `describe`；异步响应按代次与引用名丢弃过期结果。
- 密钥写入走宿主凭据域：`remote.credentials.set(apiKeyEnv引用, key)`，清除走 `remote.credentials.unset(引用)`。

**Base URL 草稿与校验**：

- 编辑时只改内存草稿；显示值在“草稿为空且未覆盖”时为空串，否则为当前覆盖值；外部配置在草稿为脏时不会覆盖用户输入。
- 规范化：去首尾空白并去掉末尾所有 `/`；空串或规范化后等于默认地址 → 视为“使用默认”；校验要求非空候选是 `http:` 或 `https:` URL，且不含 query/hash；非法时 `aria-invalid="true"`、显示 `role="alert"` 错误信息并禁用保存。
- `dirty` = Base URL 草稿与当前生效值不同，或密钥草稿非空；「放弃更改」清空两者。

**保存流程与冲突**：

1. 点击「保存」（`canSave` 才继续）：先构造 Base URL 操作——草稿未变则不产生操作；草稿规范化后等于默认地址 → `{ op: 'unset', path: ['baseURL'] }`（回退默认，去掉用户层覆盖）；否则 `{ op: 'set', path: ['baseURL'], value }`。非空的密钥草稿记为待写密钥。
2. 如有 Base URL 操作：`await configForms.get('dsh-memos').mutate(ops, 读取时的 revision)`。返回 `true` 才清空 Base URL 草稿；返回 `false`（宿主拒绝，例如别处已修改导致 revision 过期）→ 不写密钥草稿，草稿全部保留，错误提示 `宿主未接受本次保存（配置可能已在别处修改）…`；宿主镜像刷新后快照变为最新，再点保存即可重试。
3. 如还有非空密钥草稿：`await remote.credentials.set(ref, key)`。成功 → 清空密钥输入、重新 `describe` 并提示 `已保存。`；失败 → Base URL 部分保持已保存结果（如有），密钥草稿保留并提示 `保存 API Key 失败，草稿密钥已保留，请重试。`（宿主拒绝时提示检查凭据引用名）。
4. 「清除已保存的密钥」是独立动作：`unset(ref)` 成功 → 提示 `已清除保存的密钥。` 并重新 `describe`（通常变为 `未配置`）；失败 → 提示 `清除已保存的密钥失败，请重试。`。`saving` 与 `clearing` 互斥，期间禁用输入与按钮。
5. 任何编辑都会清除上一次的错误与成功提示；`controller.save()` / `discard()` / `clearStoredKey()` 在保存或清除进行中直接忽略，防止并发写入。组件卸载时 `dispose()` 取消订阅并丢弃迟到响应。

**为何只有两个字段**：用户明确要求设置页只需要配置 Key 与 Base URL；其余 29 个 `Config` 字段（配额、相关度、过滤、标签、超时、重试、`userId`、`agentId` 等）继续留在 `cordis.patch.yml`，由宿主的活配置热生效；`apiKeyEnv` 也不在界面编辑。API Key 不写配置文件，避免把密钥落到 YAML 中；字面 `apiKey` 仍按优先级最高处理。

## 3. 文案键（两语言集合一致，由 `scripts/check.mjs` 在构建产物中校验）

- 字典内嵌在 `src/client/client.tsx`（`en` 对象 + `Record<keyof typeof en, string>` 类型的 `zh`，漏键即 `tsc` 报错）；`scripts/check.mjs` 校验 en/zh key 集合一致、所有字面量 `t('…')` 的键都在字典中、两套语言在模块注册时都完成注册。通过映射表间接调用 `t(变量)` 的键（如 `KEY_STATE_KEYS`、`FAILURE_KEYS`）由 TypeScript 的 `DictKey` 约束保证存在。
- 键分组（v0.4 删除了原 dock 的 `trigger*` / `badge` / `body` / `note` / `openSettings`）：设置页说明与字段（`heading` / `settingsDescription` / `apiKeyLabel` / `apiKeyPlaceholder*` / `apiKeyHint` / `baseUrlLabel` / `baseUrlHint` / `overriddenBadge` / `useDefaultBaseUrl` / `effectiveBaseUrl` / `advancedFootnote`）；密钥状态（`keyState*`、`clearStoredKey`、`clearingStoredKey`）；操作与反馈（`save` / `saving` / `discard` / `saved` / `keyCleared` / `saveRejected` / `saveFailed` / `keySaveRejected` / `keySetFailed` / `clearFailed`）；页面状态（`loading` / `unavailable` / `readOnly` / `invalidBaseUrl`）。
- `locale/en.json`、`locale/zh.json` 只含 `meta`（title / description / detail），供 DSH 插件列表与插件详情页使用，**不含**设置页字典；v0.4 起描述只提设置页入口，不再提输入框下方入口。两者 `meta.title` 必须不同。

## 4. Host 状态（仅内部观测，不进 Client）

- `installMemosLifecycle(ctx, entry, dependencies)` 返回 `{ drain, dispose, status }`；`status()` 返回 JSON 安全快照 `MemosStatusSnapshot`（见 `src/host/lifecycle-types.ts`）：
  - `active: boolean`（dispose 开始后为 false）
  - `pendingWrites: number`（队列中与在途的写回数）
  - `recallsInjected: number`（已注入召回消息的模型步骤数）
  - `turnsCaptured: number`（已交给写队列的完成回合数）
  - `lastRecallAt?: number`、`lastAddAt?: number`（毫秒时间戳）
  - `lastError?: { area: 'config' | 'search' | 'add'; message: string }`（仅错误的安全描述）
- 快照只在 Host 内存中维护，不写入会话日志，不新增 session 事件类型；不含 API Key、Authorization、完整 URL、记忆正文或用户输入原文（`lastError.message` 来自 `MemosClientError.message` 或配置错误描述，已脱敏）。
- 配置是否就绪、开关状态、限制参数等仍通过 `config.ts` 的 `normalizeConfig`/`resolveApiKey` 在每次调用时求值；不在快照中重复暴露。
- 设置页读取的配置与密钥状态来自宿主的 `configForms` 与 `remote.credentials`（设计内的宿主服务），与 `status()` 快照无关；实时运行状态仍不向 Client 暴露：模板的 `sessionProjections` 服务只有 `register`，没有旧代码使用的 `stateOf`，Client 侧也没有可用的投影读取 API（查询 `dsh-client-*` 包未发现），因此不做伪造或轮询。实时状态的接入列为 P2（见 06 的 V-05）。

## 5. 样式与主题

- 设置页：容器 `max-width: 720px`、`width: 100%`；两个字段组之间以细分隔线区分；输入框高 34px、`border-radius: 8px`、边框用 `borderWidth/borderStyle/borderColor` 长写（避免与校验态/禁用态的 `borderColor` 混用简写触发 React 样式冲突告警），错误态边框用 `--dsw-alias-state-error-primary`（回退 `--dsw-alias-label-error`）；主按钮、次按钮、链接按钮与禁用态均用 `--dsw-alias-*` token；提示与状态文字 12px。窄屏（390px）下无横向溢出。全部为内联样式，无外部样式表、无图标 SVG（v0.4 删除 dock 后组件不再包含任何 SVG）。

## 6. 本地预览与 QA

- `pnpm dev` 启动 Vite 预览（壳：`src/preview/App.tsx` + `App.css`）；`src/preview/preview-host.ts` 用内存实现模拟 `configForms`、设置镜像与 `remote.credentials`（不含 `settingsNavigation`），只渲染真实的 `src/client/client.tsx` 注册的设置页；预览上方可切语言与“模拟宿主状态”开关（配置可写、字面 `apiKey`、凭据来源 未配置/已保存/环境变量、模拟外部修改配置）。`pnpm build` 产出 `dist/client.js`。
- `pnpm check` 的 client contract 组离线验证：模块 id、仅依赖 `react` / `react/jsx-runtime`、`inject` 三项（locale / ui-settings / api-remotes）、`ctx.inject` 依赖、en/zh 字典键一致、字面 `t('…')` 键都在字典中、**仅** `settings.section` 一个槽位的注册项（且不注册任何 dock 槽位）、卸载释放全部注册（含内层服务撤销）。
- `tests/client/settings-model.spec.ts`（27 个用例，纯 TS、无 DOM）覆盖设置页控制器：初始快照/加载/不可用、草稿与校验、保存时只写改动字段、冲突保留草稿与重试、Base URL 归一化与回退默认、密钥写入/宿主拒绝/异常、清除密钥、只读、字面 `apiKey`、环境变量来源、`apiKeyEnv` 变化与凭据引用事件、`connection/reset`、并发保存忽略与卸载清理。
- 2026-12-30（v0.3）用本地 headless Chrome（CDP）对 `pnpm dev` 预览做了 15 步交互 QA，覆盖设置页控件：初始未配置状态（保存禁用、密码框）→ 非法地址报错并禁用保存 → 输入 `https://memory.example.com/v1/` 与密钥保存（生效地址去掉尾斜杠、密钥不回显且不在 Web Storage、保存后输入清空、成功提示）→ 点击“模拟外部修改配置”后保存被拒（草稿保留、重试成功并持久化）→「放弃更改」恢复生效值 → 清除已保存密钥回到未配置 → 只读时 Base URL 禁用并提示 → 字面 `apiKey` 时提示且密钥输入禁用 → 环境变量来源提示 → 英文界面 → 390px 宽度无横向溢出 → 浏览器控制台无错误。截图与脚本未纳入仓库，临时目录已清理。v0.4 只删除了 dock 与预览标签页，设置页组件与控制器未改动，改后已通过 `pnpm typecheck`、`pnpm test` 与 `pnpm check`，未重新跑这段浏览器 QA。
- 2026-12-30 在隔离 profile 的真实 DSH 0.4.0-rc.1 Web 实例（独立 `DSH_HOME`，未触碰 desktop profile）中用无头 Chrome 实测（当时为 v0.3）：设置导航出现「MemOS 记忆」，设置页在真实宿主排版与主题变量下完整渲染；在设置页输入 API Key 与自定义 Base URL 并保存后，页面显示「已保存密钥（存储于宿主凭据库）。」/「已在设置中覆盖」/「已保存。」，隔离 profile 的 `cordis.patch.yml` 仅写入 `baseURL`（末尾斜杠被去除），Key 不出现在配置文件中；点击「清除已保存的密钥」后回到「尚未配置 API Key。」并提示「已清除保存的密钥。」。v0.4 删除 dock 后未在真实 DSH 中重跑；设置页本身不依赖会话，可从账号菜单 → 设置（或 `Ctrl+Alt+,`）直接打开。深色主题与 390px 宽度未在真实 DSH 中目视验证（仍以预览近似）；真实 MemOS 后端的召回/写入端到端未验证（见 06 §6、§7）。

## 7. 无障碍

- 设置页：两个输入框分别用 `useId` 生成 `<label htmlFor>`；密钥输入框 `aria-describedby` 指向状态行与提示，Base URL 输入框在无效时 `aria-invalid="true"` 并把错误行（`role="alert"`）加入 `aria-describedby`；密钥状态行、加载/不可用/只读提示使用 `role="status"`，成功反馈为 `role="status"`，失败反馈为 `role="alert"`；提交按钮 `type="submit"`，在浏览器中按 Enter 即触发保存（`<form onSubmit>` + `preventDefault`）；禁用态由原生 `disabled` 提供。全部交互控件为原生 `<input>` / `<button>`。
- 浏览器控制台的 React 简写/长写样式冲突告警已修复（输入框边框改为长写属性），QA 步骤确认控制台无错误。

## 8. 非目标（P2）

- 不在 Client 中直接调用 MemOS（网络请求只在 Host）；设置页只调用宿主的配置/凭据服务。
- 不向会话输入框下方添加任何 UI：v0.4 已移除 `conversation.composer.dock` 卡片、折叠胶囊与「打开设置」按钮，也不提供等价入口。
- 不提供「测试连接」按钮（已确认 v1 不做）。
- 不在设置页编辑其余 29 个 `Config` 字段与 `apiKeyEnv`；它们继续通过 `cordis.patch.yml` 配置。
- 不展示实时运行状态（未配置/就绪/停用/降级、最近召回/写回、待写回数）；Host 快照已具备，待 Client 数据通道确定后接入（06 的 V-05）。
- 不展示记忆正文；不提供搜索/删除记忆 UI；不提供业务开关切换。
