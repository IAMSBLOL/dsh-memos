import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const MODULE_ID = '@iamsb/dsh-memos';

/**
 * Vite 只负责 Client 半边：
 *
 * - `pnpm dev`（vite）：标准的 Vite + TS + React 本地预览，入口是根目录的 index.html →
 *   src/preview/main.tsx → src/preview/App.tsx。App 用假宿主调用真实的 src/client/client.tsx，方便调界面。
 * - `pnpm build`（vite build）：库模式，入口 src/client/client.tsx → dist/client.js。产物是 CJS，
 *   外层包成 DSH 的 `window.__ModuleLoader__.load({ id, factory })` 闭包；react 与
 *   react/jsx-runtime 保持外部引用，由宿主模块表提供，其余代码内联。
 *
 * Host 半边（src/host/index.ts → dist/index.js）不经过 Vite，见 tsdown.config.ts。
 */
export default defineConfig({
  plugins: [react()],
  build: {
    outDir: 'dist',
    // dist 里还有 tsdown 产出的 Host 文件，vite build 不能清空它。
    emptyOutDir: false,
    sourcemap: true,
    // 不压缩，产物保持可读，scripts/check.mjs 也能直接检查 t(...) 文案调用。
    minify: false,
    lib: {
      entry: 'src/client/client.tsx',
      formats: ['cjs'],
      fileName: () => 'client.js',
    },
    rolldownOptions: {
      external: ['react', 'react/jsx-runtime'],
      output: {
        banner: `window.__ModuleLoader__.load({ id: ${JSON.stringify(MODULE_ID)}, factory: (require) => {`,
        intro: 'var module = { exports: {} }; var exports = module.exports;',
        footer: 'return module.exports; } });',
      },
    },
  },
});
