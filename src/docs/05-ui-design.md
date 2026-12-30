# 05 · Client 设计（信息卡片）

> 版本：v0.2（实现后修订）· 2026-12-30
> 实现文件：`src/client.tsx`（内联字典与组件）、`src/App.tsx`（本地预览壳）、`dist/client.js`（构建产物）。
> 与原规划的差异：v1 的 Client 卡片是**纯信息性**的，不展示实时状态；实时状态快照只存在于 Host（`installMemosLifecycle(...).status()`），不暴露给 Client。

## 1. 宿主约束（0.4 · 模板约定）

- `src/client.tsx` 是 Client 入口，经 `dsh.client` 清单配置（`platform: web`、`immediately: true`、`inject: ['@deepseek-ai/dsh-client-ui-conversation']`）由宿主打包为 `dist/client.js`；模块 id 等于包名 `@local/dsh-memos`。
- 仅 `import 'react'` 与 `react/jsx-runtime`（由宿主模块表提供），不引入任何第三方运行时依赖，也不直接 import `@deepseek-ai/dsh-client-*` 运行时包（宿主类型以最小本地契约声明）。
- 经 `ctx.slots.inject('conversation.composer.dock', ...)` 注册，`ctx.locale` 注册 `dsh-memos` 命名空间；颜色、边框全部使用 `--dsw-alias-*` 主题 token 的内联样式。
- 卸载由宿主 fiber 负责：`ctx.effect(() => ctx.locale.register(...))` 的返回函数、`ctx.slots.inject` 返回的清理函数都会在插件卸载时执行（`scripts/check.mjs` 用假宿主验证）。

## 2. 组件结构与行为

```text
src/client.tsx    apply(ctx)：注册 en/zh 字典 + dock 槽位；组件 MemosDock（内联于 apply）
src/App.tsx       本地预览壳（Vite dev），直接调用 apply()，不访问网络
src/main.tsx      预览入口
```

- 槽位注册项：`{ name: 'conversation.composer.dock', id: 'dsh-memos', order: 5, label: 'MemOS' }`。
- 默认渲染一个胶囊按钮：`MemOS` 文案 + 图标 + chevron；点击后展开卡片，再次点击收起；展开状态 `useState` 仅保存在当前页面。
- 卡片内容三段：
  1. 标题行：`MemOS 记忆` + `云记忆` 徽标；
  2. 正文：说明“每轮首次模型请求前召回记忆、回合完成后后台写回”；
  3. 注释：fail-open 说明 + 配置位置（`cordis.patch.yml`）+ 日志命名空间（`memos-cloud`）。
- 语言切换：通过 `useSyncExternalStore` 订阅 `ctx.locale.subscribe` / `getSnapshot`，用 `ctx.locale.bind('dsh-memos')` 取当前语言文案，无需刷新页面。

## 3. 文案键（两语言集合一致，由 `scripts/check.mjs` 在构建产物中校验）

| key | zh | en |
| --- | --- | --- |
| `trigger` | MemOS | MemOS |
| `triggerTitleOpen` | 收起 MemOS 卡片 | Hide the MemOS card |
| `triggerTitleClosed` | 展开 MemOS 卡片 | Show the MemOS card |
| `badge` | 云记忆 | Cloud memory |
| `heading` | MemOS 记忆 | MemOS memory |
| `body` | 说明召回与写回时机 | 对应英文 |
| `note` | 说明 fail-open、配置与日志位置 | 对应英文 |

- 字典内嵌在 `src/client.tsx`（`en` 对象 + `Record<keyof typeof en, string>` 类型的 `zh`，漏键即 `tsc` 报错）。
- `locale/en.json`、`locale/zh.json` 只含 `meta`（title / description / detail），供 DSH 插件列表与设置页使用，**不含**卡片字典；两者 `meta.title` 必须不同。

## 4. Host 状态（仅内部观测，不进 Client）

- `installMemosLifecycle(ctx, entry, dependencies)` 返回 `{ drain, dispose, status }`；`status()` 返回 JSON 安全快照 `MemosStatusSnapshot`（见 `src/lifecycle-types.ts`）：
  - `active: boolean`（dispose 开始后为 false）
  - `pendingWrites: number`（队列中与在途的写回数）
  - `recallsInjected: number`（已注入召回消息的模型步骤数）
  - `turnsCaptured: number`（已交给写队列的完成回合数）
  - `lastRecallAt?: number`、`lastAddAt?: number`（毫秒时间戳）
  - `lastError?: { area: 'config' | 'search' | 'add'; message: string }`（仅错误的安全描述）
- 快照只在 Host 内存中维护，不写入会话日志，不新增 session 事件类型；不含 API Key、Authorization、完整 URL、记忆正文或用户输入原文（`lastError.message` 来自 `MemosClientError.message` 或配置错误描述，已脱敏）。
- 配置是否就绪、开关状态、限制参数等仍通过 `config.ts` 的 `normalizeConfig`/`resolveApiKey` 在每次调用时求值；不在快照中重复暴露。
- v1 不向 Client 暴露快照：模板的 `sessionProjections` 服务只有 `register`，没有旧代码使用的 `stateOf`，Client 侧也没有可用的投影读取 API（查询 `dsh-client-*` 包未发现），因此不做伪造或轮询。Client 只做信息展示；实时状态的接入列为 P2（见 06 的 V-05）。
- 在设置（cordis.patch.yml）中配置；界面不提供开关或配置写入。

## 5. 样式与主题

- 胶囊：`border-radius: 999px`，`border: 1px solid var(--dsw-alias-border-l1)`，背景 `var(--dsw-alias-bg-layer-1)`，文字 `var(--dsw-alias-label-primary)`，hover 无额外样式，聚焦由浏览器默认键盘焦点提供。
- 卡片：`border-radius: 12px`，`padding: 12px 14px`，背景 `var(--dsw-alias-bg-layer-1)`，边框 `var(--dsw-alias-border-l1)`；文字主色 `--dsw-alias-label-primary`、次色 `--dsw-alias-label-secondary`；图标底色 `--dsw-alias-bg-layer-2`、前景 `--dsw-alias-brand-primary`。
- 容器 `max-width: 560px`，`width: 100%`，`box-sizing: border-box`；正文 13px/1.55，注释 12px/1.5，窄屏自然换行不溢出。

## 6. 本地预览与 QA

- `pnpm dev` 启动 Vite 预览（壳：`src/App.tsx` + `index.css`）；`pnpm build` 产出 `dist/client.js`。
- 已由 `pnpm check` 的 client contract 组离线验证：模块 id、仅依赖 `react` / `react/jsx-runtime`、`inject`、slot 注册项、字典键一致、所有 `t('…')` 键都在字典中、卸载释放注册。
- 尚未在真实 DSH GUI 中目视验证明暗主题与 375px 宽度下的效果（真实实例冒烟见 06 §6）。

## 7. 无障碍

- 触发按钮是原生 `<button type="button">`，带 `aria-expanded`、`aria-controls`（展开时指向卡片 `section` 的 `useId`）与 `title`（文案随展开状态变化）。
- 卡片是 `<section aria-label=…>`；图标 SVG 带 `aria-hidden="true"` 与 `focusable="false"`，不拦截键盘事件。
- v1 未使用 `role="status"` / `aria-live`（没有动态状态更新）。

## 8. 非目标（P2）

- 不在 Client 中发起 MemOS 请求（网络请求只在 Host）。
- 不展示实时状态（未配置/就绪/停用/降级、最近召回/写回、待写回数）；Host 快照已具备，待 Client 数据通道确定后接入（06 的 V-05）。
- 不提供配置写入/开关切换；不展示记忆正文；不提供搜索/删除记忆 UI。
