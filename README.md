# dsh-memos

`@local/dsh-memos` 是一个最小可运行的 DeepSeek Harness（DSH）全栈插件模板。它在聊天输入框下方放一个「Memos」开关（中英文界面都显示 `Memos`），展开一张便签卡片，同时向 Agent 注册一个返回配置问候语的 `memos_ping` 工具。

它不是便签应用：卡片不会保存笔记，只用来演示 DSH 插件的 Host、Client、本地化、配置和元数据的完整接线方式。

## 演示了什么

| 位置 | 内容 |
| --- | --- |
| Host（`src/index.ts` → `dist/index.js`） | 原生 Schemastery `Config`（`greeting` 字段）、`ctx.effect` 清理、`memos_ping` 工具（无参数，带输出结构与文本 render） |
| Client（`src/client.tsx` → `dist/client.js`） | 普通 TSX：`import` React hooks、JSX 组件；tsdown 打包成带 `window.__ModuleLoader__.load` 外壳的 CJS 模块；`locale` 双语字典、`conversation.composer.dock` 槽位、`useState` 展开状态、`useSyncExternalStore` 跟随语言切换、只用宿主主题 token 的样式 |
| 元数据 | `locale/en.json`、`locale/zh.json`、`docs/DETAIL.md` / `DETAIL.zh.md` 单图详情、`docs/preview.svg`、`icon.svg`、`engines.dsh` |
| 工程 | TypeScript / TSX 源码（`src/`，`strict`）；`tsdown` 打包到 `dist/`（Host 为 ESM，Client 为带加载器外壳的 CJS）；`pnpm build` / `pnpm typecheck` / `pnpm check`；唯一的运行时依赖是 `@deepseek-ai/schemastery`，开发依赖为 `typescript`、`@types/react`、`react`、`tsdown`（`react` 只用于类型检查与打包解析，运行时由宿主提供） |

## 环境

- DSH `^0.4.0-rc.1`（针对 0.4.0-rc.1 编写）
- Node.js 22+ 与 pnpm（用于安装依赖和运行检查）
- TypeScript 与 tsdown 由 devDependencies 提供，不需要全局安装；`tsc` 只做 `--noEmit` 类型检查，`pnpm build` 运行 `tsdown` 打包两份产物
- 安装到 DSH 前先构建：`exports` 指向 `dist/`，仓库不提交构建产物

## 目录

```text
dsh-memos/
├─ package.json          # 包名、exports、dsh.bundle / dsh.client 清单、依赖
├─ cordis.patch.yml      # 把 dsh-memos 条目插入 Loader 组合
├─ tsconfig.json         # tsc 类型检查配置：JSX react-jsx、noEmit、ES2022 + DOM、strict
├─ tsdown.config.ts      # 打包配置：Host ESM → dist/index.js；Client CJS + 模块加载器外壳 → dist/client.js
├─ src/
│  ├─ index.ts           # Host：Config、memos_ping 工具、ctx.effect 清理
│  └─ client.tsx         # Web：普通 TSX 组件、双语字典、dock 槽位注册
├─ dist/                 # tsdown 产物（不入库）：index.js、client.js、client.js.map
├─ locale/
│  ├─ en.json            # 插件标题、描述、详情文档路径（英文）
│  └─ zh.json            # 同上（中文）
├─ docs/
│  ├─ DETAIL.md          # 英文详情：单行图片
│  ├─ DETAIL.zh.md       # 中文详情：单行图片
│  └─ preview.svg        # 640×360 无文字预览图
├─ icon.svg              # 36×36 原创图标
├─ scripts/check.mjs     # 本地自检（语法、元数据、SVG 约束、双向契约冒烟）
└─ README.md
```

## 本地检查

```bash
pnpm install
pnpm build       # tsdown 打包 src/ → dist/
pnpm typecheck   # tsc 只做类型检查，不产出文件
pnpm check       # 先类型检查，再打包，最后运行自检脚本
```

`pnpm check` 先执行 `tsc -p tsconfig.json` 类型检查，再运行 `tsdown` 打包，最后依次检查：manifest 与依赖、tsconfig、exports / 打包文件覆盖、`node --check` 语法、patch 行、双语元数据与单图详情、SVG 约束，以及两段契约冒烟测试：

- Host：用假 `ctx` 加载 `dist/index.js`，验证原生 Schemastery `Config` 的默认值与类型拒绝、`memos_ping` 注册、执行、输出 render 和清理函数；
- Client：在 `node:vm` 里执行 `dist/client.js`，验证模块 id、只从宿主 `require` `react` 与 `react/jsx-runtime`、`locale` 注册两份同 key 的字典、槽位注册以及两层清理。

它不启动浏览器，也不替代下面的真实安装验证。

## 安装到当前 profile

1. 在 DSH 的插件管理页添加本地插件，目录选择本仓库的绝对路径；也可以让 Agent 调用 `plugin_manager` 的 `install_bundle`，目标写这个绝对路径。
   新克隆的仓库先运行 `pnpm install && pnpm build`，确保 `dist/index.js` 与 `dist/client.js` 存在。
2. 在插件列表启用 **Memos**（中文界面为 **Memos 备忘**）。
3. 打开任意会话：
   - 输入框下方出现「Memos」胶囊按钮，点击展开卡片，再点一次收起；
   - 让 Agent 调用 `memos_ping`，会返回配置里的问候语；
   - 插件管理页的详情页会展示图标和预览图。

修改 `src/index.ts` 或 `src/client.tsx` 后，先运行 `pnpm build` 更新 `dist/`，再在插件管理页把插件关闭再启用即可重新组合；如果界面没有更新，刷新页面。

## 配置

`Config` 只有一个字段：

| 字段 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `greeting` | string | `Memos is ready.` | `memos_ping` 工具返回的文本 |

在插件管理页的配置编辑器中修改即可；工具输出为 `{ "message": "<greeting>" }`，render 为一个文本块。

## 扩展指引

- 改包名时，同步修改 `package.json` 的 `name`、`cordis.patch.yml` 的 `name`、`src/client.tsx` 的 `NAMESPACE`、`tsdown.config.ts` 的 `MODULE_ID`，以及 `scripts/check.mjs` 里的常量。
- 新增 Host 配置：往 `src/index.ts` 的 `Config` 里加字段并更新 `MemosConfig`，在 `apply` 里读取；Cordis 会在调用 `apply` 前校验并填入默认值。
- `src/client.tsx` 就是普通 TSX：可以正常 `import`、写 JSX、导出 `inject` 与 `apply`。`window.__ModuleLoader__.load({ id, factory })` 外壳由 `tsdown.config.ts` 的 `banner` / `intro` / `footer` 生成，不要直接改 `dist/client.js`。
- `react` 与 `react/jsx-runtime` 由宿主模块表提供（`react/jsx-runtime` 来自 `@deepseek-ai/dsh-client-ui-react`），所以打包时保持外部引用；其他第三方依赖默认会内联进 `dist/client.js`。若要引用更多宿主模块，把它们加进 `deps.neverBundle`，并在 `scripts/check.mjs` 的假 `require` 里声明。
- 模板只声明了用到的最小服务契约（`MemosHostContext`、`MemosClientContext`、`MemosLocaleService`、`MemosSlotsService`），没有引入 DSH 类型包；升级 DSH 大版本时，按官方文档核对 `tools.register`、`slots.register`、`locale` 的签名。
- 接入真实便签数据时，可以把 `src/client.tsx` 里的 `useState` 换成 DSH 的 store 或通过 Host Remote 读写；当前模板刻意不演示 Remote。
- 换文案只需要改 `src/client.tsx` 里的两套字典（`zh` 标注了 `Record<DictKey, string>`，缺 key 或拼错 key 会在 `pnpm typecheck` 报错）；`locale/*.json` 的 `meta` 是插件管理页展示用的元数据。

## 已知限制

- 不保存、不读取便签数据；卡片只展示模板说明，展开状态仅存在于当前页面的组件状态里。
- `memos_ping` 只返回配置文本，不访问网络，也不读写文件。
- Host 与 Client 目前是两条独立的演示链路，没有 Remote 调用。
- 类型声明是手写的最小契约，不是 DSH 官方类型包的完整类型；`react` 只用于类型检查与打包，运行时由宿主模块表提供。
- 针对 DSH 0.4.0-rc.1 的 Web 客户端编写；Host 侧已在本机激活验证，界面渲染以已登录 DSH 窗口中的实际效果为准，其他客户端与版本未验证。

## 许可

私有模板，`UNLICENSED`。可自由复制、修改后用于自己的插件。
