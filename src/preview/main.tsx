/**
 * Vite 本地预览入口（标准 Vite + React 写法，仅 `pnpm dev` 使用，不进入 dist/client.js）。
 * 真正的 DSH 插件入口是 src/client/client.tsx：它导出 inject 与 apply(ctx)，由宿主调用。
 */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
