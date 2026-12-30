/**
 * @local/dsh-memos — Web 半边。
 *
 * 由 DSH 的模块加载器直接执行，不需要打包：模块只从宿主模块表里取 `react`，
 * 文案通过 `locale` 服务注册，卡片挂在会话输入框下方的 dock 槽位。
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-memos',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    const NAMESPACE = 'dsh-memos';
    const SLOT = 'conversation.composer.dock';
    const ORDER = 5;

    /** 两套字典必须保持相同的 key 集合，scripts/check.mjs 会校验。 */
    const dictionaries = {
      en: {
        trigger: 'Memos',
        triggerTitleOpen: 'Hide the memos card',
        triggerTitleClosed: 'Show the memos card',
        badge: 'Plugin template',
        heading: 'Memos',
        body: 'This card comes from the dsh-memos template. It registers a Web slot, follows the app language, and keeps its open state in this tab.',
        note: 'Notes are not saved yet. Click Memos again to collapse the card.',
      },
      zh: {
        trigger: 'Memos',
        triggerTitleOpen: '收起 Memos 卡片',
        triggerTitleClosed: '展开 Memos 卡片',
        badge: '插件模板',
        heading: 'Memos',
        body: '这张卡片来自 dsh-memos 模板：它注册了一个 Web 槽位，跟随界面语言切换文案，并且只在当前页面保存展开状态。',
        note: '目前还不会保存便签内容；再次点击“Memos”即可收起卡片。',
      },
    };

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
    };

    function MemoGlyph() {
      return h(
        'svg',
        {
          width: 16,
          height: 16,
          viewBox: '0 0 16 16',
          fill: 'none',
          'aria-hidden': true,
          focusable: 'false',
          style: { display: 'block', flex: 'none' },
        },
        h('path', {
          d: 'M4.5 2.25h4.35L12.5 5.9v6.85a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1V3.25a1 1 0 0 1 1-1Z',
          stroke: 'currentColor',
          strokeWidth: 1.3,
          strokeLinejoin: 'round',
        }),
        h('path', {
          d: 'M8.85 2.25V5.9h3.65',
          stroke: 'currentColor',
          strokeWidth: 1.3,
          strokeLinejoin: 'round',
        }),
        h('path', {
          d: 'M5 8.1h5',
          stroke: 'currentColor',
          strokeWidth: 1.3,
          strokeLinecap: 'round',
        }),
        h('path', {
          d: 'M5 10.2h3.2',
          stroke: 'currentColor',
          strokeWidth: 1.3,
          strokeLinecap: 'round',
        }),
      );
    }

    function Chevron({ open }) {
      return h(
        'svg',
        {
          width: 12,
          height: 12,
          viewBox: '0 0 12 12',
          fill: 'none',
          'aria-hidden': true,
          focusable: 'false',
          style: {
            ...styles.chevron,
            transform: open ? 'rotate(180deg)' : 'none',
          },
        },
        h('path', {
          d: 'M2.5 4.5 6 8l3.5-3.5',
          stroke: 'currentColor',
          strokeWidth: 1.4,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        }),
      );
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NAMESPACE, 'en', dictionaries.en));
        ctx.effect(() => ctx.locale.register(NAMESPACE, 'zh', dictionaries.zh));

        const t = ctx.locale.bind(NAMESPACE);
        // 每次快照变化（切换语言或晚到的字典）都会触发重渲染；t 读取当前活动语言。
        const subscribe = (onChange) => ctx.locale.subscribe(onChange);
        const getSnapshot = () => ctx.locale.getSnapshot();

        function MemosDock() {
          const [open, setOpen] = React.useState(false);
          const cardId = React.useId();
          React.useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

          return h(
            'div',
            { style: styles.dock },
            h(
              'button',
              {
                type: 'button',
                'aria-expanded': open,
                'aria-controls': open ? cardId : undefined,
                title: open ? t('triggerTitleOpen') : t('triggerTitleClosed'),
                onClick: () => setOpen((value) => !value),
                style: styles.trigger,
              },
              h(MemoGlyph),
              h('span', { style: styles.triggerLabel }, t('trigger')),
              h(Chevron, { open }),
            ),
            open
              ? h(
                  'section',
                  { id: cardId, 'aria-label': t('heading'), style: styles.card },
                  h(
                    'span',
                    { style: styles.iconTile, 'aria-hidden': true },
                    h(MemoGlyph),
                  ),
                  h(
                    'div',
                    { style: styles.content },
                    h(
                      'div',
                      { style: styles.headingRow },
                      h('strong', { style: styles.heading }, t('heading')),
                      h('span', { style: styles.badge }, t('badge')),
                    ),
                    h('p', { style: styles.body }, t('body')),
                    h('p', { style: styles.note }, t('note')),
                  ),
                )
              : null,
          );
        }

        // slots 服务会把注册挂到调用方 fiber 上，卸载插件时会自动撤销。
        ctx.slots.inject(SLOT, () =>
          ctx.slots.register(
            { name: SLOT, id: NAMESPACE, order: ORDER, label: 'Memos' },
            MemosDock,
          ),
        );
      },
    };
  },
});
