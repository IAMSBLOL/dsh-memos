# src/host/core — MemOS 云端协议核心

本目录是 `@memtensor/memos-cloud-plugin-core`（私有 workspace 包，位于旧仓库 `packages/core/src`）的内联副本，用作插件唯一的 MemOS HTTP 协议与数据处理实现。

- 来源：`D:\2026\MemOS-Cloud-OpenClaw-Plugin\packages\core\src`，上游 `LICENSE` 为 Apache License 2.0。
- 许可：本目录代码沿用 Apache-2.0，全文见仓库根目录 [`LICENSE`](../../../LICENSE) 与 [`LICENSE-NOTE.md`](../../../LICENSE-NOTE.md)。
- 修改：没有改动算法与行为；只把包内自引用和 `@memtensor/memos-cloud-plugin-core` 导入替换成相对路径 `./index`，并新增本说明文件。`tests/host/core/` 中的用例移植自上游 `packages/core/test/*.spec.ts`，仅调整了导入路径。
- 文件：`types.ts`（请求/响应类型）、`memos-client.ts`（HTTP 客户端、超时、重试）、`memos-errors.ts`、`memos-response.ts`（响应解析）、`payloads.ts`（请求体构造）、`filter.ts`（过滤条件构造）、`recall-projection.ts`（召回投影与截断）、`serialization.ts`（安全 JSON 序列化）、`index.ts`（统一导出）。

升级上游核心时，请整体替换本目录下对应文件，并把本段说明与上游测试一并同步。
