/**
 * @local/dsh-memos — Web 半边（普通 TSX 源码，`pnpm build` 由 Vite 库模式打包到 dist/client.js，
 * 配置见 vite.config.ts；`pnpm dev` 的本地预览壳 src/App.tsx 也直接调用这里的 apply()）。
 *
 * 这里就是普通的 ES 模块 + JSX：`import { useState } from 'react'`。
 * 打包器把 React 保持为外部依赖，并把整个模块包进 DSH 的
 * `window.__ModuleLoader__.load({ id, factory })` 闭包；运行时 `require('react')`
 * 与 `require('react/jsx-runtime')` 都由宿主模块表提供（后者来自
 * `@deepseek-ai/dsh-client-ui-react`）。
 *
 * 文案通过 `locale` 服务注册，卡片挂在会话输入框下方的 dock 槽位。
 * 卡片是纯信息性的（v1 不展示实时状态），展开状态只保存在当前页面。
 */
import { useId, useState, useSyncExternalStore } from 'react';
import type { CSSProperties } from 'react';

/** `locale` 服务快照里模板用到的字段。 */
export interface LocaleSnapshot {
  active: string;
  revision: number;
}

/** `locale` 服务里模板用到的方法，签名与真实 DSH `LocaleRuntime` 一致。 */
export interface MemosLocaleService {
  register(namespace: string, locale: string, dictionary: Record<string, string>): () => void;
  bind(namespace: string): (key: string) => string;
  subscribe(listener: () => void): () => void;
  getSnapshot(): LocaleSnapshot;
}

/** `slots.register` 的注册项。 */
export interface MemosSlotRegistration {
  name: string;
  id: string;
  order: number;
  label: string;
}

/** `slots` 服务里模板用到的方法。 */
export interface MemosSlotsService {
  inject(name: string, setup: () => () => void): () => void;
  register(options: MemosSlotRegistration, component: () => unknown): () => void;
}

/** Client 侧 apply 需要的 Context；真实 DSH Context 是它的超集。 */
export interface MemosClientContext {
  effect(setup: () => () => void): void;
  locale: MemosLocaleService;
  slots: MemosSlotsService;
}

export const inject = ['slots', 'locale'];

const NAMESPACE = 'dsh-memos';
const SLOT = 'conversation.composer.dock';
const ORDER = 5;

/** Both dictionaries keep the same key set; `scripts/check.mjs` verifies it at build time. */
const en = {
  trigger: 'MemOS',
  triggerTitleOpen: 'Hide the MemOS card',
  triggerTitleClosed: 'Show the MemOS card',
  badge: 'Cloud memory',
  heading: 'MemOS memory',
  body: 'Before the first model step of each turn, dsh-memos recalls relevant memories from MemOS and attaches them as read-only context. Completed turns are saved back in the background.',
  note: 'Recalls and saves are fail-open: memory outages never block the model. Configure the API key, recall, and sync in cordis.patch.yml; activity is logged under "memos-cloud".',
} satisfies Record<string, string>;

type DictKey = keyof typeof en;

// 中文文案少一个 key 或多一个拼错的 key，tsc 都会报错。
const zh: Record<DictKey, string> = {
  trigger: 'MemOS',
  triggerTitleOpen: '收起 MemOS 卡片',
  triggerTitleClosed: '展开 MemOS 卡片',
  badge: '云记忆',
  heading: 'MemOS 记忆',
  body: '每轮对话在首次模型请求前，dsh-memos 会从 MemOS 召回相关记忆，作为只读上下文附加给模型；回合完成后，对话内容会由后台队列写回 MemOS。',
  note: '召回与写入都是 fail-open 的：记忆服务异常不会阻塞模型。API Key、召回与同步参数在 cordis.patch.yml 中配置，运行日志记录在 "memos-cloud" 命名空间下。',
};

/** `scripts/check.mjs` 会在运行时校验两套字典的 key 集合完全一致。 */
const dictionaries: Record<'en' | 'zh', Record<DictKey, string>> = { en, zh };

const styles = {
  dock: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-start',
    gap: 8,
    width: '100%',
    maxWidth: 560,
    boxSizing: 'border-box',
  },
  trigger: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    padding: '5px 12px',
    border: '1px solid var(--dsw-alias-border-l1)',
    borderRadius: 999,
    background: 'var(--dsw-alias-bg-layer-1)',
    color: 'var(--dsw-alias-label-primary)',
    fontFamily: 'inherit',
    fontSize: 12,
    fontWeight: 500,
    lineHeight: '18px',
    cursor: 'pointer',
  },
  triggerLabel: { display: 'inline-block' },
  chevron: { display: 'block', flex: 'none' },
  card: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: 10,
    width: '100%',
    boxSizing: 'border-box',
    padding: '12px 14px',
    border: '1px solid var(--dsw-alias-border-l1)',
    borderRadius: 12,
    background: 'var(--dsw-alias-bg-layer-1)',
    color: 'var(--dsw-alias-label-primary)',
  },
  iconTile: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    flex: 'none',
    width: 28,
    height: 28,
    borderRadius: 8,
    background: 'var(--dsw-alias-bg-layer-2)',
    color: 'var(--dsw-alias-brand-primary)',
  },
  content: { minWidth: 0, flex: 1 },
  headingRow: {
    display: 'flex',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  heading: { fontSize: 13, fontWeight: 600, lineHeight: '20px' },
  badge: {
    padding: '1px 8px',
    borderRadius: 999,
    background: 'var(--dsw-alias-bg-layer-2)',
    color: 'var(--dsw-alias-label-secondary)',
    fontSize: 11,
    lineHeight: '16px',
  },
  body: {
    margin: '4px 0 0',
    color: 'var(--dsw-alias-label-secondary)',
    fontSize: 13,
    lineHeight: 1.55,
  },
  note: {
    margin: '6px 0 0',
    color: 'var(--dsw-alias-label-secondary)',
    fontSize: 12,
    lineHeight: 1.5,
  },
} satisfies Record<string, CSSProperties>;

function MemoGlyph() {
  return (
    <svg
      width={16}
      height={16}
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
      focusable="false"
      style={{ display: 'block', flex: 'none' }}
    >
      <path
        d="M4.5 2.25h4.35L12.5 5.9v6.85a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1V3.25a1 1 0 0 1 1-1Z"
        stroke="currentColor"
        strokeWidth={1.3}
        strokeLinejoin="round"
      />
      <path
        d="M8.85 2.25V5.9h3.65"
        stroke="currentColor"
        strokeWidth={1.3}
        strokeLinejoin="round"
      />
      <path
        d="M5 8.1h5"
        stroke="currentColor"
        strokeWidth={1.3}
        strokeLinecap="round"
      />
      <path
        d="M5 10.2h3.2"
        stroke="currentColor"
        strokeWidth={1.3}
        strokeLinecap="round"
      />
    </svg>
  );
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg
      width={12}
      height={12}
      viewBox="0 0 12 12"
      fill="none"
      aria-hidden="true"
      focusable="false"
      style={{
        ...styles.chevron,
        transform: open ? 'rotate(180deg)' : 'none',
      }}
    >
      <path
        d="M2.5 4.5 6 8l3.5-3.5"
        stroke="currentColor"
        strokeWidth={1.4}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function apply(ctx: MemosClientContext): void {
  ctx.effect(() => ctx.locale.register(NAMESPACE, 'en', dictionaries.en));
  ctx.effect(() => ctx.locale.register(NAMESPACE, 'zh', dictionaries.zh));

  const t: (key: DictKey) => string = ctx.locale.bind(NAMESPACE);
  // 每次快照变化（切换语言或晚到的字典）都会触发重渲染；t 读取当前活动语言。
  const subscribe = (onChange: () => void): (() => void) => ctx.locale.subscribe(onChange);
  const getSnapshot = (): LocaleSnapshot => ctx.locale.getSnapshot();

  function MemosDock() {
    const [open, setOpen] = useState(false);
    const cardId = useId();
    useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

    return (
      <div style={styles.dock}>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={open ? cardId : undefined}
          title={open ? t('triggerTitleOpen') : t('triggerTitleClosed')}
          onClick={() => setOpen((value) => !value)}
          style={styles.trigger}
        >
          <MemoGlyph />
          <span style={styles.triggerLabel}>{t('trigger')}</span>
          <Chevron open={open} />
        </button>
        {open ? (
          <section id={cardId} aria-label={t('heading')} style={styles.card}>
            <span style={styles.iconTile} aria-hidden="true">
              <MemoGlyph />
            </span>
            <div style={styles.content}>
              <div style={styles.headingRow}>
                <strong style={styles.heading}>{t('heading')}</strong>
                <span style={styles.badge}>{t('badge')}</span>
              </div>
              <p style={styles.body}>{t('body')}</p>
              <p style={styles.note}>{t('note')}</p>
            </div>
          </section>
        ) : null}
      </div>
    );
  }

  // slots 服务会把注册挂到调用方 fiber 上，卸载插件时会自动撤销。
  ctx.slots.inject(SLOT, () =>
    ctx.slots.register(
      { name: SLOT, id: NAMESPACE, order: ORDER, label: 'MemOS' },
      MemosDock,
    ),
  );
}
