# 许可与来源说明

- 本插件整体以 Apache License 2.0 发布，全文见同目录 [`LICENSE`](./LICENSE)。
- `src/host/core/` 内联自 `@memtensor/memos-cloud-plugin-core`（原私有 workspace 包，`D:\2026\MemOS-Cloud-OpenClaw-Plugin\packages\core\src`），其上游 `LICENSE` 文件为 Apache License 2.0；复制时仅把对 `@memtensor/memos-cloud-plugin-core` 的包导入改为相对路径导入，逻辑未改动。详见 [`src/host/core/README.md`](./src/host/core/README.md)。
- `src/host/capture.ts`、`src/host/config.ts`、`src/host/config-validation.ts`、`src/host/payloads.ts`、`src/host/recall.ts`、`src/host/write-queue.ts` 及 `tests/` 中对应测试移植自旧插件 `@memtensor/memos-cloud-dsh-plugin@0.1.3`（`D:\2026\MemOS-Cloud-OpenClaw-Plugin\packages\dsh`，其 `LICENSE` 文件为 Apache-2.0；该包 `package.json` 中的 `"license": "MIT"` 字段与 `LICENSE` 文件不一致，以 `LICENSE` 文件为准）。
- `src/host/lifecycle.ts`、`src/host/index.ts`、`src/client/client.tsx`、`src/host/dsh-contracts.ts`、`src/host/sdk-runtime.ts`、`scripts/check.mjs`、`locale/` 与 `docs/` 为在模板 `@local/dsh-memos` 基础上的新实现或改写。
- 上述移植文件的修改点：删除 DSH 0.1–0.3 专属类型与 `settings.register`/`settings.yaml` 自动迁移路径；依赖由私有包导入改为本地相对导入；`src/host/lifecycle.ts` 重新实现为不依赖 `settings` 服务的 0.4 生命周期。
