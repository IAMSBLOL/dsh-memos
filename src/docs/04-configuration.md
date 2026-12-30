# 04 · 配置参考

> 版本：v0.2（实现后修订）· 2026-12-30
> 配置 schema 自旧包 `@memtensor/memos-cloud-dsh-plugin@0.1.3` 继承，字段名、默认值与约束不变；行为变化见 [02-migration-analysis.md](./02-migration-analysis.md)。

## 1. 配置入口与形态

- **配置文件**：`profiles/<profile>/cordis.patch.yml`（桌面版位于 `~/.dsh/profiles/<name>/cordis.patch.yml`，以实际 `DSH_PROFILE_DIR` 为准）。
- **插件行**（沿用模板 `cordis.patch.yml`）：

  ```yaml
  - patch:
      - id: dsh-memos
        apply: false
        config:
          apiKey: env:YOUR_API_KEY
          baseURL: https://memos.memtensor.cn/api/openmem/v1
  ```

  `apply: false` 含义：该行在配置中心登记但暂不启用；验证阶段保持 `apply: false`，确认后再改为启用（见 [06-test-plan.md](./06-test-plan.md)）。键 `apiKey` 支持字面值或凭据引用（`env:VAR`、`file:...` 等宿主支持形式）。
- **活配置**：宿主以 `Config`（`RuntimeConfig`，schemastery `volatile` 包装）传入；插件每次使用时经 `configSnapshot → normalizeConfig` 求值，因此保存设置后无需重启。

## 2. 字段参考

### 2.1 连接与身份

| 字段 | 类型 | 默认 | 约束 | 说明 |
| --- | --- | --- | --- | --- |
| `apiKey` | string | — | 非空白；`role('secret')` | MemOS API Key。省略时按 §3 的优先级解析 |
| `apiKeyEnv` | string | `MEMOS_API_KEY` | 非空；`role('credential-ref')` | 密钥引用名：既作为凭据宿主引用，也作为环境变量名回退 |
| `baseURL` | string | `https://memos.memtensor.cn/api/openmem/v1` | 非空；末尾 `/` 被去除 | MemOS Open API 根地址 |
| `userId` | string | `deepseek-harness-user` | — | 记忆归属；省略时依次回退 `MEMOS_USER_ID` 环境变量、内置默认值 |
| `agentId` | string | — | 非空 | MemOS `agent_id`；多智能体模式下被预设名覆盖（见 §2.5） |
| `appId` | string | — | 非空 | MemOS `app_id` |

### 2.2 能力开关

| 字段 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `recallEnabled` | boolean | `true` | 是否在首步召回记忆 |
| `addEnabled` | boolean | `true` | 是否在回合完成后写回消息 |
| `includeAssistant` | boolean | `true` | 写回是否包含助手回复 |
| `includeSubagents` | boolean | `false` | 子代理回合是否也参与召回与写回 |
| `multiAgentMode` | boolean | `false` | 以 agent preset 作为 `agent_id`，并启用每智能体独立的过滤规则 |
| `recallGlobal` | boolean | `true` | 召回是否跨会话：`true` 不传 `conversation_id`；`false` 传 `dsh:<sessionId>` |
| `includePreference` | boolean | `true` | 搜索是否包含偏好记忆 |
| `includeToolMemory` | boolean | `false` | 搜索是否包含工具记忆 |
| `allowPublic` | boolean | `false` | 写回是否写入公共记忆 |
| `asyncMode` | boolean | `true` | 写回是否异步（`/add/message` 的 `async_mode`） |

### 2.3 配额与阈值

| 字段 | 类型 | 默认 | 约束 | 说明 |
| --- | --- | --- | --- | --- |
| `memoryLimitNumber` | integer | `6` | 1–25 | 搜索返回记忆条数上限 |
| `preferenceLimitNumber` | integer | `6` | 1–25 | 偏好条数上限 |
| `toolMemoryLimitNumber` | integer | `6` | 1–25 | 工具记忆条数上限 |
| `relativity` | number | `0.45` | 0–1 | 召回的相对相关度阈值 |
| `queryPrefix` | string | `''` | — | 拼接在查询词前的引导语 |
| `maxQueryChars` | integer | `4000` | 1–100000 | 查询词长度上限（含前缀） |
| `maxRecallChars` | integer | `12000` | 1–100000 | 召回注入文本总长度上限 |
| `maxItemChars` | integer | `2000` | 1–100000 | 单条记忆截断上限 |
| `maxMessageChars` | integer | `12000` | 1–100000 | 写回单条消息长度上限 |
| `timeoutMs` | integer | `5000` | 100–180000 | 写入超时基准；也约束搜索结果等待 |
| `searchTimeoutMs` | integer | `min(timeoutMs, 5000)` | 100–5000 | 搜索超时（可选） |
| `syncAddTimeoutMs` | integer | `timeoutMs` | 100–180000 | 同步写回超时（`asyncMode=false` 时生效，可选） |
| `searchRetries` | integer | `1` | 0–3 | 搜索重试次数（仅网络错误/5xx/超时） |
| `addRetries` | integer | `0` | 0–3 | 写回重试次数（仅网络错误/5xx/超时） |

派生值：`searchTimeoutMs = 配置值 ?? min(timeoutMs, 5000)`；`syncAddTimeoutMs = 配置值 ?? timeoutMs`；`addTimeoutMs = asyncMode ? min(timeoutMs, 5000) : syncAddTimeoutMs`。上限 `180000ms`。

### 2.4 过滤与知识库

| 字段 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `filter` | JSON object | — | MemOS `filter` 条件；必须可序列化为 JSON（有限数字、无 undefined） |
| `knowledgebaseIds` | string[] | — | 搜索限定的知识库 id；元素非空白 |
| `tags` | string[] | `["deepseek-harness"]` | 写回标签；元素非空白 |
| `info` | Record<string, string> | — | 写回附加信息；键非空、值非空白 |
| `allowKnowledgebaseIds` | string[] | — | 写回允许的知识库 id |

### 2.5 多智能体

`multiAgentMode: true` 时：

1. `agent_id` 使用会话的 agent preset 名（`agentPresets.presetForSession(session)`，空值表示顶层会话不传）；否则使用 `agentId`。
2. `filter` 校验分两次进行：对哨兵值 `dsh-agent-preset-a` / `dsh-agent-preset-b` 分别生成规则并校验，保证任意 preset 名合法（旧实现见 `config-validation` / `normalizeConfig`）。
3. 写回 `info` 增加 `dsh_agent_preset`；`dsh_origin` 为 `top-level` 或 `subagent`。

## 3. API Key 解析顺序

1. **配置显式值** `apiKey`（非空白即采用）。
2. **宿主凭据**：`credentials.resolve(credentialRef(apiKeyEnv))` 返回的凭据值。
3. **启动环境变量**：`launchEnvironment.get(apiKeyEnv)?.value`。
4. 无可用值 → 视为未配置（`configured=false`）：召回与写回都跳过，不发起请求，不产生告警噪音。

所有解析失败（例如凭据宿主不可用）都必须 fail-open 并去重告警；任何状态、日志与卡片都不显示密钥内容。

## 4. 运行期校验与归一化

- `normalizeConfig(raw)` 在每次使用时执行，应用下列规整：
  - 字符串去首尾空白；空字符串按 `undefined` 处理；
  - `baseURL` 去尾部 `/`；
  - 单选字段（如布尔/枚举）保持原值；
  - `filter` 做 JSON 值与有限数校验；`info` 做键值校验；数组做非空白校验；
  - 派生 `userId`、`baseURL` 与超时值（见 §2.3）。
- 校验失败时：跳过对应能力（召回/写回均不可用），记录一次 `warnOnce('config', …)`，错误消息形如 `MemOS config skipped: <原因>`；不通过抛出异常阻断宿主。
- **宿主内置启动校验**：`Config` 仍带有 `role('secret')` / `role('credential-ref')` 标记，宿主配置编辑器据此渲染掩码/凭据选择控件（离线单测与 `~standard.validate` 通过；真实 Settings 表单行为待实机验证，见 02 的 V-03）。

## 5. 热更新语义

| 变更 | 生效时机 | 影响范围 |
| --- | --- | --- |
| 开关类（`recallEnabled` / `addEnabled`） | 下一次召回/写回判定 | 无需重启；关闭后不再发起新请求 |
| 连接类（`baseURL` / `apiKey` / `apiKeyEnv`） | 下一次请求构造客户端时 | 在途请求使用旧快照继续 |
| 超时/重试/条数等 | 下一次请求 | 在途任务不中断（除非宿主中止信号） |
| 预设名相关内容（`multiAgentMode` / `agentId`） | 下一次调用 | — |

边界：由于事件处理器引用的是同一活配置对象，热更新在无重启的情况下即可生效；旧实现通过 `settings.register` 触发 `internal/config` 校验，本方案**不依赖**该路径：`internal/config` 验证器仅在宿主存在该瀑布时额外提供校验（见 02 的 V-03）。

## 6. 旧版配置迁移

**不做自动迁移**。原因与步骤见 [02-migration-analysis.md](./02-migration-analysis.md) 的 M5 小节；用户从 `cordis.patch.yml` 中 `memos-cloud` 行手工复制 `config:` 到 `dsh-memos` 行即可（字段完全同名）。旧版 `settings.yaml` 中的历史值不再读取。

## 7. 示例

最小配置（密钥取自环境变量 `MEMOS_API_KEY`）：

```yaml
config:
  userId: alice
  recallEnabled: true
  addEnabled: true
```

完整示例（多智能体 + 过滤 + 自定义超时）：

```yaml
config:
  apiKey: env:MEMOS_API_KEY
  userId: alice
  multiAgentMode: true
  recallGlobal: true
  memoryLimitNumber: 8
  preferenceLimitNumber: 4
  includeToolMemory: true
  toolMemoryLimitNumber: 4
  relativity: 0.5
  knowledgebaseIds: ["kb-personal"]
  filter:
    and:
      - eq:
          - user_id
          - alice
  tags: ["deepseek-harness", "team-a"]
  info:
    project: memos
  timeoutMs: 6000
  searchTimeoutMs: 2500
  searchRetries: 2
  asyncMode: true
```

## 8. 安全提示

- 不要把 `apiKey` 的字面值提交到版本库；使用 `env:` 或凭据引用形式，并确保环境变量仅在运行环境可见。
- `filter` / `info` / `tags` 会被发送到 MemOS 服务端，不要放本地路径、密码等敏感信息。
- 日志、Host 状态快照与 Client 卡片一律不输出密钥、`Authorization` 头、完整请求 URL、记忆正文或用户输入原文；详见 [05-ui-design.md](./05-ui-design.md)。
- 写回内容包含会话消息（受 `includeAssistant` / `includeToolMemory` 控制），请确认目标 MemOS 租户的数据范围与合规要求。
