import { defineConfig } from 'tsdown';

const MODULE_ID = '@local/dsh-memos';

/**
 * 两份构建：
 * - Host（src/index.ts → dist/index.js）：普通 Node ESM，依赖外部安装的 @deepseek-ai/schemastery；
 * - Client（src/client.tsx → dist/client.js）：浏览器 CJS，外层包成 DSH 的
 *   `window.__ModuleLoader__.load({ id, factory })` 闭包；react 与 react/jsx-runtime
 *   保持外部引用，由宿主模块表提供，其余代码内联。
 */
export default defineConfig([
  {
    entry: { index: 'src/index.ts' },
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
  },
  {
    entry: { client: 'src/client.tsx' },
    outDir: 'dist',
    format: 'cjs',
    inputOptions: { platform: 'browser' },
    target: 'es2022',
    dts: false,
    clean: false,
    sourcemap: true,
    deps: {
      neverBundle: ['react', 'react/jsx-runtime'],
    },
    outputOptions: {
      entryFileNames: 'client.js',
      banner: `window.__ModuleLoader__.load({ id: ${JSON.stringify(MODULE_ID)}, factory: (require) => {`,
      intro: 'var module = { exports: {} }; var exports = module.exports;',
      footer: 'return module.exports; } });',
    },
  },
]);
