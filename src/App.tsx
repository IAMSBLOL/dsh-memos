/**
 * 本地 Vite 预览壳（`pnpm dev` 用，仅开发期存在，不进入 dist/client.js）。
 *
 * 它不是 DSH 插件的入口：这里模拟一个最小的宿主（locale 与 slots 服务），调用真实
 * 插件入口 src/client.tsx 的 apply()，再把注册到 dock 槽位的组件渲染到页面里。
 * 这样改界面时可以享受 Vite 的 HMR，而不用每次重装插件。
 */
import { useState } from 'react';
import type { ComponentType } from 'react';
import { apply } from './client';
import type {
  LocaleSnapshot,
  MemosClientContext,
  MemosLocaleService,
  MemosSlotsService,
} from './client';
import './App.css';

type Language = 'en' | 'zh';

interface PreviewHost {
  Dock: ComponentType;
  setLanguage(language: Language): void;
}

function createPreviewHost(): PreviewHost {
  let active: Language = 'en';
  const dictionaries: Record<string, Record<string, string>> = {};
  const listeners = new Set<() => void>();
  let snapshot: LocaleSnapshot = { active, revision: 0 };

  const locale: MemosLocaleService = {
    register(_namespace, localeId, dictionary) {
      dictionaries[localeId] = dictionary;
      return () => {
        delete dictionaries[localeId];
      };
    },
    bind(namespace) {
      return (key) => dictionaries[active]?.[key] ?? `${namespace}.${key}`;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot() {
      return snapshot;
    },
  };

  let Dock: (() => unknown) | undefined;
  const slots: MemosSlotsService = {
    inject(_name, setup) {
      return setup();
    },
    register(_options, component) {
      Dock = component;
      return () => {
        Dock = undefined;
      };
    },
  };

  const ctx: MemosClientContext = {
    effect(setup) {
      setup();
    },
    locale,
    slots,
  };

  apply(ctx);
  if (!Dock) throw new Error('dsh-memos did not register a dock component');
  const registered = Dock as unknown as ComponentType;

  return {
    Dock: registered,
    setLanguage(next) {
      active = next;
      snapshot = { active, revision: snapshot.revision + 1 };
      for (const listener of listeners) listener();
    },
  };
}

export default function App() {
  const [host] = useState(createPreviewHost);
  const [language, setLanguage] = useState<Language>('en');
  const Dock = host.Dock;

  function switchLanguage() {
    const next: Language = language === 'en' ? 'zh' : 'en';
    setLanguage(next);
    host.setLanguage(next);
  }

  return (
    <div className="preview">
      <header className="preview__bar">
        <span className="preview__badge">Vite 本地预览 · 模拟宿主</span>
        <button type="button" className="preview__lang" onClick={switchLanguage}>
          {language === 'en' ? '切换到中文' : 'Switch to English'}
        </button>
      </header>
      <main className="preview__panel">
        <p className="preview__hint">
          下面是模拟的会话输入框，输入框下方的 Memos 组件来自真实的 src/client.tsx。
        </p>
        <div className="preview__composer">
          <div className="preview__input" aria-hidden="true">
            Ask anything…
          </div>
          <Dock />
        </div>
      </main>
    </div>
  );
}
