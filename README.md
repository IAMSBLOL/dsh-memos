# dsh-memos

`@local/dsh-memos` 是一个最小可运行的 DeepSeek Harness（DSH）全栈插件模板。它在聊天输入框下方放一个「Memos」开关（中英文界面都显示 `Memos`），展开一张便签卡片，同时向 Agent 注册一个返回配置问候语的 `memos_ping` 工具。

它不是便签应用：卡片不会保存笔记，只用来演示 DSH 插件的 Host、Client、本地化、配置和元数据的完整接线方式。

## 演示了什么

| 位置 | 内容 |
| --- | --- |
| Host（`src/index.ts` → `dist/index.js`） | 原生 Schemastery `Config`（`greeting` 字段）、`ctx.effect` 清理、`memos_ping` 工具（无参数，带输出结构与文本 render） |
| Client（`src/client.tsx` → `dist/client.js`） | 普通 TSX：`import` React hooks、JSX 组件；Vite 库模式（`@vitejs/plugin-react`）打包成带 `window.__ModuleLoader__.load` 外壳的 CJS 模块；`locale` 双语字典、`conversation.composer.dock` 槽位、`useState` 展开状态、`useSyncExternalStore` 跟随语言切换、只用宿主主题 token 的样式 |
| 元数据 | `locale/en.json`、`locale/zh.json`、`docs/DETAIL.md` / `DETAIL.zh.md` 单图详情、`docs/preview.svg`、`icon.svg`、`engines.dsh` |
| 本地预览（仅开发用） | 标准的 Vite + TS + React 应用：`index.html` → `src/main.tsx` → `src/App.tsx`；预览壳模拟 `locale` / `slots` 服务并调用真实的 `src/client.tsx` 的 `apply()`，`pnpm dev` 即可在浏览器里点开卡片、切换中英文 |
| 工程 | TypeScript / TSX 源码（`src/`，`strict`）；Host 由 `tsdown` 打包成 ESM（`dist/index.js`），Client 由 Vite 库模式打包成带加载器外壳的 CJS（`dist/client.js`）；`pnpm dev` / `pnpm build` / `pnpm typecheck` / `pnpm check`；唯一的运行时依赖是 `@deepseek-ai/schemastery`，开发依赖为 `typescript`、`@types/react`、`@types/react-dom`、`react`、`react-dom`、`tsdown`、`vite`、`@vitejs/plugin-react`（`react`、`react-dom` 只用于类型检查、打包解析与本地预览，插件运行时 React 由宿主提供） |

## 环境

- DSH `^0.4.0-rc.1`（针对 0.4.0-rc.1 编写）
- Node.js 22.12+ 与 pnpm（Vite 8 要求 Node `^20.19.0 || >=22.12.0`）
- TypeScript、tsdown、Vite 与 React 由 devDependencies 提供，不需要全局安装；`tsc` 只做 `--noEmit` 类型检查，`pnpm build` 依次运行 `tsdown`（Host）与 `vite build`（Client）
- 安装到 DSH 前先构建：`exports` 指向 `dist/`，仓库不提交构建产物

## 目录

```text
dsh-memos/
├─ package.json          # 包名、exports、dsh.bundle / dsh.client 清单、依赖
├─ cordis.patch.yml      # 把 dsh-memos 条目插入 Loader 组合
├─ tsconfig.json         # tsc 类型检查配置：JSX react-jsx、noEmit、ES2022 + DOM、strict
├─ tsdown.config.ts      # Host 打包配置：src/index.ts → dist/index.js（ESM、Node 22）
├─ vite.config.ts        # Client 构建：Vite 库模式 + React 插件 → dist/client.js（带模块加载器外壳）
├─ index.html            # 本地预览页入口（标准 Vite React 写法，仅 pnpm dev 使用）
├─ src/
│  ├─ index.ts           # Host：Config、memos_ping 工具、ctx.effect 清理
│  ├─ client.tsx         # Client（DSH 插件入口）：普通 TSX 组件、双语字典、dock 槽位注册
│  ├─ main.tsx           # 本地预览入口：createRoot(<App />)
│  ├─ App.tsx            # 本地预览壳：假 locale / slots 宿主调用真实 apply(ctx)
│  ├─ App.css            # 仅预览页使用的样式（含预览用的主题 token 回退值）
│  ├─ index.css          # 仅预览页使用的全局样式
│  └─ vite-env.d.ts      # Vite 客户端类型（CSS 导入等）
├─ dist/                 # 构建产物（不入库）：index.js、client.js、client.js.map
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
pnpm dev         # Vite 本地预览：默认 http://localhost:5173，只调界面、不连接 DSH
pnpm build       # tsdown 打包 Host、vite build 打包 Client → dist/
pnpm typecheck   # tsc 只做类型检查，不产出文件
pnpm check       # 类型检查 + 两次打包 + 自检脚本
```

`pnpm check` 先执行 `tsc -p tsconfig.json` 类型检查，再依次运行 `tsdown` 与 `vite build` 打包，最后依次检查：manifest 与依赖、tsconfig、Vite 接线、exports / 打包文件覆盖、`node --check` 语法、patch 行、双语元数据与单图详情、SVG 约束，以及两段契约冒烟测试：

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

改 `src/client.tsx` 时可以先 `pnpm dev` 在本地预览页里调界面（改它会即时热更新）。要进 DSH，修改 `src/index.ts` 或 `src/client.tsx` 后先运行 `pnpm build` 更新 `dist/`，再在插件管理页把插件关闭再启用即可重新组合；如果界面没有更新，刷新页面。

## 配置

`Config` 只有一个字段：

| 字段 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `greeting` | string | `Memos is ready.` | `memos_ping` 工具返回的文本 |

在插件管理页的配置编辑器中修改即可；工具输出为 `{ "message": "<greeting>" }`，render 为一个文本块。

## 扩展指引

- 改包名时，同步修改 `package.json` 的 `name`、`cordis.patch.yml` 的 `name`、`src/client.tsx` 的 `NAMESPACE`、`vite.config.ts` 的 `MODULE_ID`，以及 `scripts/check.mjs` 里的常量。
- 新增 Host 配置：往 `src/index.ts` 的 `Config` 里加字段并更新 `MemosConfig`，在 `apply` 里读取；Cordis 会在调用 `apply` 前校验并填入默认值。
- `src/client.tsx` 就是普通 TSX：可以正常 `import`、写 JSX、导出 `inject` 与 `apply`。`window.__ModuleLoader__.load({ id, factory })` 外壳由 `vite.config.ts` 的 `banner` / `intro` / `footer` 生成，不要直接改 `dist/client.js`。
- `react` 与 `react/jsx-runtime` 由宿主模块表提供（`react/jsx-runtime` 来自 `@deepseek-ai/dsh-client-ui-react`），所以在 `vite.config.ts` 的 `rolldownOptions.external` 里保持外部引用；其他第三方依赖默认会内联进 `dist/client.js`。若要引用更多宿主模块，把它们加进 `external`，并在 `scripts/check.mjs` 的假 `require` 里声明。
- `pnpm dev` 的预览壳只在浏览器里模拟 `locale` / `slots` 服务，不加载 DSH 宿主：预览页没有真实主题 token，`src/App.css` 里给了预览用的色值；HMR 也只作用于这个预览页，不能热更新运行中的 DSH 窗口。不要在 `src/client.tsx` 里 `import` CSS——Vite 库模式会把样式抽成独立文件，而 DSH 不会加载它；卡片样式继续用内联样式 + 宿主主题 token，`src/App.css` / `src/index.css` 只属于预览壳。
- 模板只声明了用到的最小服务契约（`MemosHostContext`、`MemosClientContext`、`MemosLocaleService`、`MemosSlotsService`），没有引入 DSH 类型包；升级 DSH 大版本时，按官方文档核对 `tools.register`、`slots.register`、`locale` 的签名。
- 接入真实便签数据时，可以把 `src/client.tsx` 里的 `useState` 换成 DSH 的 store 或通过 Host Remote 读写；当前模板刻意不演示 Remote。
- 换文案只需要改 `src/client.tsx` 里的两套字典（`zh` 标注了 `Record<DictKey, string>`，缺 key 或拼错 key 会在 `pnpm typecheck` 报错）；`locale/*.json` 的 `meta` 是插件管理页展示用的元数据。

## 已知限制

- 不保存、不读取便签数据；卡片只展示模板说明，展开状态仅存在于当前页面的组件状态里。
- `memos_ping` 只返回配置文本，不访问网络，也不读写文件。
- Host 与 Client 目前是两条独立的演示链路，没有 Remote 调用。
- 类型声明是手写的最小契约，不是 DSH 官方类型包的完整类型；`react` 只用于类型检查与打包，运行时由宿主模块表提供。
- `pnpm dev` 是独立预览页，不等同于在 DSH 中运行：插件是否被宿主加载、槽位是否出现，仍需 `pnpm build` 后在 DSH 里重新启用插件验证。
- 针对 DSH 0.4.0-rc.1 的 Web 客户端编写；Host 侧已在本机激活验证，界面渲染以已登录 DSH 窗口中的实际效果为准，其他客户端与版本未验证。

## 许可

私有模板，`UNLICENSED`。可自由复制、修改后用于自己的插件。
