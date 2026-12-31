import { defineConfig } from 'tsdown';

/**
 * 只负责 Host 半边：src/host/index.ts → dist/index.js，普通 Node ESM，
 * 依赖外部安装的 @deepseek-ai/schemastery。
 *
 * Client 半边（src/client/client.tsx → dist/client.js）由 Vite 库模式构建，见 vite.config.ts。
 * clean 会清空 dist，所以 `pnpm build` 必须先跑 tsdown、再跑 vite build。
 */
export default defineConfig({
  entry: { index: 'src/host/index.ts' },
  outDir: 'dist',
  format: 'esm',
  platform: 'node',
  target: 'node22',
  dts: false,
  clean: true,
  fixedExtension: false,
  deps: {
    neverBundle: ['@deepseek-ai/schemastery'],
  },
  outputOptions: {
    entryFileNames: 'index.js',
  },
});
