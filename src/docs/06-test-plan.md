# 06 · 测试与验收记录

> 版本：v0.2（实现后修订）· 2026-12-30
> 本机环境：Windows，Node `v26.13.1`，pnpm `9.15.1`，DSH `0.4.0-rc.1`（desktop profile，未改动）。

## 1. 实际执行结果（2026-12-30）

| 命令 | 结果 |
| --- | --- |
| `pnpm typecheck`（`tsc --noEmit`，含 `src` 与 `tests`） | 通过 |
| `pnpm test`（`vitest run`，10 个文件） | **174 passed / 4 skipped**；跳过的是需要真实 MemOS Key 的 live 契约测试（`tests/memos-cloud.contract.spec.ts`，仅当 `MEMOS_API_KEY` 等环境变量存在时运行） |
| `pnpm build`（`tsdown && vite build`） | 通过：`dist/index.js`（Host ESM）、`dist/client.js`（Client 模块外壳）、`dist/client.js.map` |
| `pnpm check`（重写后的 `scripts/check.mjs`，**11 组**） | 全部通过（见 §3） |
| 真实 DSH 实例加载 | 未执行（见 §6、§7） |

## 2. 测试层级

```text
L1 静态：pnpm typecheck && pnpm check（含 Host/Client 产物契约）
L2 单元：pnpm test —— 离线、无 DSH 运行时、不触网（live 契约测试自动跳过）
L3 构建：pnpm build
L4 契约：scripts/check.mjs 的 host contract / client contract 组（对真实产物做动态检查）
L5 实机冒烟：未执行（需要把包加载进 DSH 实例；本机 desktop profile 未改动）
L6 手工 UI QA：未执行（依赖 L5）
```

## 3. `scripts/check.mjs` 的 11 个检查组

| 组 | 检查内容 |
| --- | --- |
| manifest | `package.json`：name/version/license `Apache-2.0`/engines.dsh `^0.4.0-rc.1`/`dsh.client`/`dsh.server`/`schemastery ~3.21.0`/devDependencies/scripts |
| typescript | `tsconfig.json` 严格模式与关键编译选项、`include`、关键源文件存在 |
| vite | Vite 库模式配置（外部 react 等、模块外壳） |
| exports & files | `exports`（`.`、`./client`、`./package.json`、`./icon`、`./locale/*.json`）与 `files` 覆盖构建产物、清单、locale、docs、icon、README、LICENSE |
| syntax | `node --check dist/index.js`、`dist/client.js`、`scripts/check.mjs` |
| patch | `cordis.patch.yml` 行 id/apply 与包名一致 |
| metadata | `locale/*.json` 的 `meta`：title 含 MemOS、description、detail 指向的详情文档存在且为单行图片；en/zh title 不同 |
| artwork | `icon.svg`（36×36，≤256KiB）、`docs/preview.svg`（640×360，≤1MiB），禁止 script/style/text/foreignObject/事件属性/href |
| host contract | 动态 `import dist/index.js`：`name='dsh-memos'`、`inject=[]`、`apply` 函数；`Config` 的 `~standard.validate` 通过默认值与非法值用例；假宿主 `apply` 后注册 3 个监听（`agent/pre-step` 带 `{prepend:true}`、`session/event`、`session/flush`）、1 个 effect、1 个 `internal/config` 验证器；清理函数执行后全部注销且幂等 |
| client contract | `vm` 加载 `dist/client.js`：模块 id `@local/dsh-memos`、factory 仅 `require('react')` 与 `react/jsx-runtime`、`inject=['slots','locale']`、en/zh 字典键一致、所有 `t('…')` 键都在字典中、slot `conversation.composer.dock` / id `dsh-memos` / order 5 / label `MemOS`、清理释放全部注册 |
| repository | 测试文件、`tests/core`、`src/core/README.md`（来源与 Apache-2.0）、内联 core 入口、`LICENSE` 全文、`LICENSE-NOTE.md`、README 的实机冒烟章节 |

## 4. 单元测试文件与覆盖点（`tests/`）

约定：**不导入任何 `@deepseek-ai/*`** 运行时包；时间与随机性通过参数注入或 `vi.useFakeTimers()`；网络用 `fetch` 注入或假 client；不触网。

| 文件 | 覆盖点 |
| --- | --- |
| `config.spec.ts` | 默认值；字段规整（空白/尾部斜杠）；非法值（filter 非对象、info 空键、超时越界、quota 越界、数组空元素、非有限数字）；派生超时；`userId` 回退链；`resolveApiKey` 优先级（显式 > 凭据 > 环境 > 无）；无 Key → configured false；volatile 包装 `get()` 活读取；snapshot 传普通对象；校验错误带 `memos-cloud:` 前缀 |
| `capture.spec.ts` | 直接用户文本抽取；只取最后用户消息；assistant 仅属于本 turn；工具调用/结果的归属与截断；v4 与 legacy 工具结果双路径；`[non-text tool result omitted]`；无用户 → undefined；`maxMessageChars` 多字节截断；append-surface 判定（宿主函数缺失时读 `surfaceOp`） |
| `payloads.spec.ts` | `recallGlobal` 两种 `conversation_id` 语义；`dsh:` 前缀与 100 字符上限的 sha256 回退；`queryPrefix` 拼接与 `maxQueryChars` 截断；多智能体 `agent_id` 判定；filter/knowledgebaseIds 映射；source 平台映射；`tags`/`info`（integration、dsh_origin、dsh_tags、dsh_agent_preset）合并；`allowPublic`、`asyncMode`、`appId` 等传递 |
| `recall.spec.ts` | `projectRecall` 取 3 类明细；`maxItemChars`/`maxTotalChars` 边界与截断标记；空数据 → 无投影；消息头尾与警告语；插入位置（首个直接用户消息前）；不修改原数组；`<memos-recall>` 内容 JSON 转义（`</memos-recall>` 不能逃逸）；宿主 `createUserMessage` 缺失时的回退消息结构 |
| `lifecycle.spec.ts` | 监听注册（`{prepend:true}`、重复安装前置、`internal/config` 验证器、dispose 后清空）；首步召回注入（source kind `plugin:memos-cloud`、form `recall`、`<memos-recall>` 与记忆值、原数组不变、`recallsInjected`/`lastRecallAt`）；`step!==1`、非 `enter` 决策、已中止 signal、子代理（默认跳过、`includeSubagents:true` 生效）不搜/按配置搜；搜索失败（`MemosClientError` timeout）两次只告警一次、返回原决策、`lastError.area='search'`；超时 `searchTimeoutMs` 不挂起；`turn/end completed` 后写回一次（请求字段、`dsh_origin='top-level'`、tags/info、messages=[user,assistant]、`turnsCaptured`/`pendingWrites`/`lastAddAt`）；同 turn 重复事件不重复写；`cancelled` 忽略；子代理默认不写回、`addEnabled:false` 不写回；`session/flush` 按会话等待（deferred add 未释放时 flush 未完成、其他会话 flush 不阻塞、release 后完成）；`dispose` 幂等、之后事件不再触达 client |
| `memos-cloud.contract.spec.ts` | live 搜索契约（回环到真实 MemOS，需环境变量 `MEMOS_API_KEY`、`MEMOS_CONTRACT_USER_ID`，可选 `MEMOS_CONTRACT_KB_ID`、`MEMOS_CONTRACT_BASE_URL`）；默认跳过 |
| `core/memos-client.spec.ts`、`core/payloads.spec.ts`、`core/filter.spec.ts`、`core/recall-projection.spec.ts` | 自旧包 `packages/core` 移植（仅改导入路径），覆盖请求构造、URL/头/体、错误分类、超时中止、重试、过滤规则、投影排序/截断/转义 |

未移植：旧包的 `tests/fixtures/*`、`scripts/{check-sdk,host-cli,host-smoke,profile-smoke,standalone-smoke,live-regression}*`（依赖旧 DSH 运行时或真实服务）。

## 5. 夹具与注入点

- 测试内联假对象：`tests/lifecycle.spec.ts` 的 `createFakeContext`（`on`/`effect`/`get`/`logger.warn`/`fire`）与 `createFakeClient`（`search`/`add` 的 `vi.fn`）；`installMemosLifecycle(ctx, entry, { clientFactory, platform, shutdownTimeoutMs })` 注入。
- 宿主共享模块（`@deepseek-ai/dsh-credentials` 等）在离线环境不可解析，各调用点走本地回退：`createUserMessage` 手动构造、`isAppendSurfaceEvent` 读 `surfaceOp`、`credentialRef`/`launchEnvironmentOf` 由 `config.ts` 的 `defaultAccessors` 处理。
- 宿主类型集中在 `src/dsh-contracts.ts`（运行时仅导出 `PLUGIN_ID` 等常量，无 DSH 导入）与 `src/dsh-llm-types.d.ts`（`declare module '@deepseek-ai/dsh-llm/types'`）；客户端类型内联在 `src/client.tsx`。

## 6. 实机冒烟（L5）——尚未执行

已查明的约束：本机 DSH desktop profile 位于 `C:\Users\17353\.dsh\profiles\desktop`（`DSH_HOME=C:\Users\17353\.dsh`，`DSH_PROFILE=desktop`，`DSH_NODE_EXECUTABLE=D:\AI-App\dsh\DeepSeek Harness.exe`，DSH 版本 `0.4.0-rc.1`）。安装插件需要修改用户正在使用的 profile（或搭建隔离 profile 后启动新的 DSH 实例），属于 Q-04 的范围；本轮未改动。

验证步骤（隔离 profile 优先）：

1. 启动本地 HTTP 桩（`127.0.0.1:18080`）：`POST /api/openmem/v1/search/memory` 返回 `{code:0,data:{memory_detail_list:[…],preference_detail_list:[],tool_memory_detail_list:[]}}`；`POST /api/openmem/v1/add/message` 返回 `{code:0,data:{success:true,status:'queued'}}`；记录请求 JSON；支持失败模式。
2. 准备临时 profile 的 `cordis.patch.yml`：插件行 `id: dsh-memos`、`apply: true`、`config: { baseURL: http://127.0.0.1:18080/api/openmem/v1, apiKey: env:MEMOS_API_KEY, userId: smoke, recallEnabled: true, addEnabled: true, recallGlobal: true }`；`MEMOS_API_KEY` 通过启动环境注入。
3. 用临时 `DSH_HOME`/profile 启动 DSH（不覆盖 desktop 数据），在会话中发送一条消息。
4. 断言：
   - 桩收到 1 次 `/search/memory`：`user_id=smoke`、`query` 含用户消息、`source=deepseek_harness_win`、`memory_limit_number=6`、`recallGlobal=true` 时无 `conversation_id`；
   - 模型上下文包含 `<memos-recall>` 注入消息（可让桩返回“记住：口令是 PINEAPPLE 42”，以模型回答间接验证）；
   - 回合结束后桩收到 1 次 `/add/message`：`messages` 含 user 与 assistant（`includeAssistant=true`）、`info.integration=deepseek-harness`、`info.dsh_origin=top-level`、`info.dsh_tags` 含 `deepseek-harness`、`async_mode=true`、`conversation_id=dsh:<sessionId>`。
5. 失败降级场景：桩 500 / 超时 / 空记忆 / 无 Key / 写回慢于 flush 预算 / 卸载插件——会话均不阻塞，日志出现一次去重告警（无 Key 时无告警），无未捕获异常。
6. 可选：用真实 `baseURL` + Key 重复上一步，确认 `code=0` 且响应字段名与实现假设一致（`memory_detail_list` 等）。

## 7. 待运行时确认项（V 项）的当前状态

| 编号 | 待验证项 | 离线状态 | 仍需实机确认 |
| --- | --- | --- | --- |
| V-01 | 宿主共享模块导出（`credentialRef` / `launchEnvironmentOf` / `createUserMessage` / `isAppendSurfaceEvent`） | 调用点均有本地回退，单测覆盖回退路径 | 宿主内 `createRequire` 是否能解析 `@deepseek-ai/dsh-*` |
| V-02 | `@deepseek-ai/dsh-llm/types` 的消息来源声明 | `src/dsh-llm-types.d.ts` 声明 `plugin:memos-cloud`；`tsc` 通过（工程未装 DSH 类型包，按环境差异靠 `src/dsh-llm-types.d.ts` / `src/dsh-contracts.ts` 透传） | 真实类型检查与插入消息不报来源未知 |
| V-03 | schemastery `~3.21.0` 的 `role`/`volatile` 在宿主设置表单中的表现 | `Config` 校验通过 `~standard.validate`；`volatile` 包装单测通过 | 设置页渲染与保存热更新 |
| V-04 | `agentPresets.presetForSession` | 代码路径存在，`null` 不回退 header | 真实会话返回值 |
| V-05 | Client 读取 Host 状态的通道 | 已确认 `sessionProjections` 仅 `register`、无 `stateOf`；Client 未找到投影读取 API；v1 卡片为纯信息性 | P2：若宿主提供 wire view Client API 再接入 |
| V-06 | 插件 `inject` 需求 | 新插件 `inject = []`，不依赖宿主服务注入即可激活 | 启动日志确认无缺失服务告警 |
| V-07 | 隔离 profile 启动方式 | 未执行 | 用临时 `DSH_HOME` 启动 |
| V-08 | `session/event` 事件形状（`turn/end.data.reason`、`turn/start.data.turn` 等） | 兼容旧代码读取方式（`reason.kind==='completed'` 等），单测用同等形状夹具 | 实机触发一轮对话并记录事件 |

## 8. 验收标准映射（当前状态）

| AC（见 01 §8） | 证据 | 状态 |
| --- | --- | --- |
| AC-01 构建与 check | `pnpm build`、`pnpm check`（11 组） | 通过 |
| AC-02 类型与静态检查 | `pnpm typecheck` | 通过 |
| AC-03 单元测试 | `pnpm test` 174 passed / 4 skipped（live） | 通过 |
| AC-04 实机冒烟 | §6 | 未执行 |
| AC-05 降级行为 | 单测（lifecycle）已覆盖；实机未执行 | 部分 |
| AC-06 无私有依赖 | `package.json` 无 `@memtensor/*`、无 `workspace:`；`src/core` 内联 | 通过 |
| AC-07 许可 | `LICENSE`、`LICENSE-NOTE.md`、`license: Apache-2.0` 由 check 校验 | 通过 |
| AC-08 文档同步 | `src/docs/*`、README、`docs/DETAIL*.md`、locale 已按实现修订；02 的 V 项结论见 §7 | 通过 |
| AC-09 Client 契约 | `pnpm check` 的 client contract 组 | 通过（真实 GUI 目视未执行） |

## 9. 风险与回滚

- 0.4.0-rc 期间宿主 API 仍可能变化（V-01..V-08 中尚未实机确认的项）。
- 回滚：本轮未改动 DSH profile 与全局配置；新插件为独立包 `@local/dsh-memos`，卸载旧模板行或删除包即可；`cordis.patch.yml` 行保持 `apply: false` 直到实机验证完成。
