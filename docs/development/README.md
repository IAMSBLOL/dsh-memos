# MemOS Cloud × DeepSeek Harness 插件重构文档

> 位置：`docs/development/`（本仓库 `D:\2026\dsh-memos`，即用户指定的“当前文件夹”）
> 状态：需求稿 v0.1 + 实现后修订 v0.2 + 设置页增补 v0.3 · 2026-12-30（Host/Client/测试已实现并通过离线验证；实机冒烟未执行，见 06）
> v0.3 变更：新增 `设置 → MemOS` 设置页（API Key 与 Base URL，见 05、04 §1.1、01 FR-15）；Client 测试增至 27 个设置页用例（共 201 passed / 4 skipped）。
> 目标运行环境：DeepSeek Harness **0.4.0-rc.1**（desktop profile 实测），Node `^24.22.3 || >=26.13.1`（本机 v26.13.1，pnpm 9.15.1）

## 1. 这份文档要解决什么

把旧插件 `@memtensor/memos-cloud-dsh-plugin@0.1.3`（位于 `D:\2026\MemOS-Cloud-OpenClaw-Plugin\packages\dsh`，面向 DSH 0.1.0-rc.6 ~ 0.3.x）重构为适配最新 DeepSeek Harness 0.4 的独立插件；工程基线是当前仓库的初始插件模板（当前包名为 `@iamsb/dsh-memos`）。

本文档先固化“要做什么、为什么这样做、做到什么算完成”，再进入实现。所有结论都基于已实际读取的旧包源码、模板源码和 DSH 0.4.0-rc.1 运行期 API 目录；仍待运行时确认的点集中列在 [02-migration-analysis.md](./02-migration-analysis.md) 与 [01-requirements.md](./01-requirements.md) 的待确认问题中。

## 2. 文档索引

| 文档 | 内容 |
| --- | --- |
| [01-requirements.md](./01-requirements.md) | 需求规格说明（SRS）：范围、功能需求 FR、非功能需求 NFR、验收标准 AC、待确认问题 Q |
| [02-migration-analysis.md](./02-migration-analysis.md) | 旧插件扫描结论、DSH 0.4 变化事实、逐项迁移决策与风险 |
| [03-architecture.md](./03-architecture.md) | 目标架构：模块图、三条数据流、接口契约、关键设计决策（ADR） |
| [04-configuration.md](./04-configuration.md) | 配置项参考：字段、默认值、约束、凭据解析、请求映射，以及设置页可编辑项（§1.1） |
| [05-ui-design.md](./05-ui-design.md) | Client 端设计：设置页（API Key 状态与写入、Base URL 草稿/校验/冲突/清除）、文案、隐私边界与预览 QA（v0.4 起无 dock 卡片） |
| [06-test-plan.md](./06-test-plan.md) | 测试与验收计划：基线、单测矩阵、构建检查、实机冒烟步骤 |

推荐阅读顺序：01 → 02 → 03 → 04 → 05 → 06。

## 3. 结论速览

1. **核心行为保持**：每轮首个模型步骤前按需召回并插入记忆上下文；回合（turn）成功后按会话写回 MemOS；单会话串行队列、`session/flush` 等待队列；任何失败都不影响对话主流程（fail-open）。
2. **0.4 适配集中在四处**：
   - LLM 消息来源声明迁至 `@deepseek-ai/dsh-llm/types`（0.4.0-alpha.3 起的硬性要求）；
   - `Config` 由 0.4 的 Settings 表单直接投影，不再调用已不存在的 `settings.register`；
   - 事件监听选项使用对象形式（`{ prepend: true }`，旧 boolean 短写已在 0.4.0-alpha.1 移除——旧代码已是对象形式，新代码沿用）；
   - 通过 `agentPresets.presetForSession`、`credentials`、`configEditor` 等 0.4 服务读取宿主状态，不使用已消失的 `sessionProjections.stateOf`。
3. **去掉私有 workspace 依赖**：旧插件依赖的 `@memtensor/memos-cloud-plugin-core`（private，不可发布）共 9 个源文件，内联进新包 `src/host/core/`，使新包可独立构建与发布。
4. **设置页（v0.4 简化）**：`settings.section` 注册 `设置 → MemOS 记忆`，只编辑 API Key（宿主凭据域、只写不读）与 Base URL（`configForms` 带 revision 提交），其余字段留在 `cordis.patch.yml`。按用户要求，v0.4 起移除了 `conversation.composer.dock` 槽位的说明卡片、折叠胶囊与「打开设置」按钮，Client 不再向会话输入框添加任何 UI。实时状态快照由 Host 的 `status()` 提供（不接入 Client，见 05/06 的 V-05）。
5. **身份与兼容**：包名为 `@iamsb/dsh-memos`，行 id 保持 `dsh-memos`（见 Q-01）；配置字段名、默认值、语义与旧插件 100% 兼容；旧 `settings.yaml` 自动迁移不纳入 v1（见 Q-02）。
6. **许可合规**：旧包 LICENSE 文件为 Apache-2.0（其 package.json 的 `"license": "MIT"` 字段与 LICENSE 文件不一致，属旧包瑕疵）；新包复制其代码与测试，应声明 `Apache-2.0` 并随包附带 Apache-2.0 全文与来源说明。

## 4. 事实来源

- 旧包源码逐文件读取：`src/{index,config,config-validation,lifecycle,lifecycle-types,capture,recall,payloads,write-queue,sdk-runtime,settings-compat}.ts`、`README.zh.md`、`package.json`、`LICENSE`，以及 core 包 `src/` 下 9 个源文件（`filter`、`memos-client`、`memos-errors`、`memos-response`、`payloads`、`recall-projection`、`serialization`、`types`、`index`）。
- 模板源码读取与基线验证（旧模板路径）：`package.json`、`cordis.patch.yml`、`src/index.ts`、`src/client.tsx`、`src/App.tsx`、`vite.config.ts`、`tsdown.config.ts`、`scripts/check.mjs`、`locale/*.json`、`docs/DETAIL*.md`。2026-12-30 运行 `pnpm check`，10 组检查全部通过。
- 实现与验证：Host（`src/host/{index,config,config-validation,lifecycle,lifecycle-types,capture,recall,payloads,write-queue,sdk-runtime}.ts`、`src/host/core/*` 内联 9 文件）、Client（`src/client/client.tsx` 设置页、`src/client/settings-model.ts` 控制器）、共用默认值（`src/shared/defaults.ts`）、预览（`src/preview/preview-host.ts` 模拟宿主与 `src/preview/App.tsx` 等外壳）、测试（`tests/` 11 个文件，201 passed / 4 skipped live，含 `tests/client/settings-model.spec.ts` 27 用例）与 `scripts/check.mjs`（11 组）均已完成；`pnpm typecheck`、`pnpm test`、`pnpm build`、`pnpm check` 全部通过，`pnpm dev` 预览的 headless Chrome 15 步交互 QA 在 v0.3 阶段完成（详见 06、05 §6；v0.4 删除了 dock）。
- DSH 0.4.0-rc.1 运行期事实：`cordis_inspect` 读取的 Host 事件目录（`agent/pre-step`、`session/event`、`session/flush` 等）与服务目录（`agentPresets`、`configEditor`、`credentials`、`sessionProjections`、`settings` 等）签名。
- DSH 官方升级指南索引（`@deepseek-ai/dsh` 包内 `docs/upgrade-guide/README.md`）与 dsh-doc 文档（Host/Client 插件规范、Settings/Config、消息来源、最佳实践）。
- **未做的事**：新插件尚未在运行中的 DSH 实例中加载验证（需改动/新建 profile，属 Q-04）；实机冒烟步骤见 06 §6。

## 5. 术语

| 术语 | 含义 |
| --- | --- |
| 召回（recall / search） | 在每轮首个模型步骤前调用 `/search/memory`，把返回记忆作为插件消息插入上下文 |
| 写回（add / memorize） | 回合成功后采集本轮用户（及可选助手、工具）消息，调用 `/add/message` 存入 MemOS |
| 回合（turn）/ 步骤（step） | DSH 一轮对话由若干模型步骤组成；一个回合以 `turn/start` 开始、`turn/end` 结束 |
| 顶层会话 / 子代理会话 | `session.header.origin` 分别为默认与 `'subagent'` 的会话 |
| 预设（agent preset） | DSH 的代理预设；`agentPresets.presetForSession(session)` 返回当前预设 id 或 `null` |
| 活配置（volatile config） | 0.4 宿主把插件 Config 作为可热更新的配置引用传入（`{ get(): Config }`），修改后无需重载插件 |
| fail-open | 召回/写回任何失败只记录一次告警并跳过，不改变模型回合结果 |
