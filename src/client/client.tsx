/**
 * @local/dsh-memos — Web 半边（普通 TSX 源码，`pnpm build` 由 Vite 库模式打包到 dist/client.js，
 * 配置见 vite.config.ts；`pnpm dev` 的本地预览壳 src/preview/App.tsx 也直接调用这里的 apply()）。
 *
 * 这里就是普通的 ES 模块 + JSX：`import { useState } from 'react'`。
 * 打包器把 React 保持为外部依赖，并把整个模块包进 DSH 的
 * `window.__ModuleLoader__.load({ id, factory })` 闭包；运行时 `require('react')`
 * 与 `require('react/jsx-runtime')` 都由宿主模块表提供（后者来自
 * `@deepseek-ai/dsh-client-ui-react`）。
 *
 * 文案通过 `locale` 服务注册，界面只有一处：原生设置分区 `settings.section`（id 为 memos）
 * 里的配置页，只编辑 API Key 与 Base URL，其余参数仍在 cordis.patch.yml 中配置。
 * 设置页逻辑全部在 src/client/settings-model.ts；插件不向会话输入框区域注入任何 UI。
 */
import { useId, useSyncExternalStore } from 'react';
import type { CSSProperties } from 'react';
import {
  MemosSettingsController,
  SETTINGS_NAMESPACE,
} from './settings-model.ts';
import type {
  MemosConfigFormsService,
  MemosKeyState,
  MemosRemoteService,
  MemosSettingsFailure,
} from './settings-model.ts';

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

/** `slots.register` 的注册项；label 可以是字符串或按当前语言求值的 thunk。 */
export interface MemosSlotRegistration {
  name: string;
  id: string;
  order: number;
  label: string | (() => string);
  locale?: string;
}

/** `slots` 服务里模板用到的方法。 */
export interface MemosSlotsService {
  inject(name: string, setup: () => () => void): () => void;
  register(options: MemosSlotRegistration, component: () => unknown): () => void;
}

/**
 * Client 侧 apply 需要的 Context；真实 DSH Context 是它的超集。
 * configForms / remote / on / inject 都是可选的：缺少它们时不挂载任何界面（设置页会在
 * 对应服务就绪后再挂载）；真实宿主与预览壳都提供全部服务。
 */
export interface MemosClientContext {
  effect(setup: () => () => void): void;
  locale: MemosLocaleService;
  slots: MemosSlotsService;
  configForms?: MemosConfigFormsService;
  remote?: MemosRemoteService;
  on?(name: 'connection/reset', listener: () => void): () => void;
  inject?(deps: readonly string[], callback: (scope: MemosClientContext) => void): void;
}

export const inject = ['slots', 'locale'];

const NAMESPACE = SETTINGS_NAMESPACE;
/** 设置导航里的分区 id。 */
const SETTINGS_SECTION = 'memos';
/** 排在官方“通用”(0)、“模型”(10) 之后。 */
const SETTINGS_ORDER = 40;

/** Both dictionaries keep the same key set; `scripts/check.mjs` verifies it at build time. */
const en = {
  heading: 'MemOS memory',
  settingsDescription: 'Connect dsh-memos to MemOS cloud memory. Save an API key and, if needed, a custom endpoint. Recall, sync, filtering and timeout tuning remain in cordis.patch.yml.',
  apiKeyLabel: 'API key',
  apiKeyPlaceholder: 'Enter the MemOS API key',
  apiKeyPlaceholderReplace: 'Enter a new key to replace the current one',
  apiKeyHint: 'The key is kept in the host credential store, never written to the config file or shown again. Credential reference: ',
  keyStateLoading: 'Checking the credential status…',
  keyStateUnconfigured: 'No API key is configured yet.',
  keyStateStored: 'A key is stored in the host credential store.',
  keyStateEnvironment: 'No key is stored here; it is supplied by the host environment.',
  keyStateLiteral: 'A literal apiKey is set in the configuration file. It takes precedence over the key stored here; remove it from cordis.patch.yml to manage the key on this page.',
  keyStateUnavailable: 'The credential status is unavailable right now.',
  keyStatePending: 'A new key is staged; save to apply it.',
  clearStoredKey: 'Clear stored key',
  clearingStoredKey: 'Clearing…',
  baseUrlLabel: 'Base URL',
  baseUrlHint: 'Leave blank to use the default endpoint. A trailing slash is removed automatically.',
  overriddenBadge: 'Overridden in settings',
  useDefaultBaseUrl: 'Use default',
  invalidBaseUrl: 'Enter a valid http:// or https:// address without a query string or fragment, or leave the field blank to use the default.',
  effectiveBaseUrl: 'Effective endpoint: ',
  readOnly: 'This deployment stores settings read-only, so the base URL cannot be changed here.',
  loading: 'Loading configuration…',
  unavailable: 'MemOS settings are unavailable because the host does not expose this plugin’s configuration.',
  save: 'Save',
  saving: 'Saving…',
  discard: 'Discard changes',
  saved: 'Saved.',
  keyCleared: 'Stored key cleared.',
  saveRejected: 'The host did not accept these settings, possibly because they changed elsewhere. The latest settings were reloaded and your draft is kept.',
  saveFailed: 'Saving failed. Your draft is kept; please try again.',
  keySaveRejected: 'The host did not accept the API key (check that the credential reference is valid). Your key draft is kept.',
  keySetFailed: 'Storing the API key failed. Your key draft is kept; please try again.',
  clearFailed: 'Clearing the stored key failed. Please try again.',
  advancedFootnote: 'Recall, sync, filtering and timeout options stay in cordis.patch.yml; changes apply without restarting.',
} satisfies Record<string, string>;

type DictKey = keyof typeof en;

// 中文文案少一个 key 或多一个拼错的 key，tsc 都会报错。
const zh: Record<DictKey, string> = {
  heading: 'MemOS 记忆',
  settingsDescription: '配置 dsh-memos 连接 MemOS 云记忆服务。可在此保存 API Key，并按需修改服务地址；召回、同步、过滤与超时等调优参数仍在 cordis.patch.yml 中配置。',
  apiKeyLabel: 'API Key',
  apiKeyPlaceholder: '输入 MemOS API Key',
  apiKeyPlaceholderReplace: '输入新的 API Key 以替换当前密钥',
  apiKeyHint: '密钥只保存在宿主凭据库中，不会写入配置文件，也不会回显。凭据引用：',
  keyStateLoading: '正在读取密钥状态…',
  keyStateUnconfigured: '尚未配置 API Key。',
  keyStateStored: '已保存密钥（存储于宿主凭据库）。',
  keyStateEnvironment: '此处未保存密钥，密钥由宿主环境提供。',
  keyStateLiteral: '配置文件中直接写入了 apiKey，它的优先级高于此处保存的密钥；如需在此管理密钥，请先从 cordis.patch.yml 中移除 apiKey。',
  keyStateUnavailable: '暂时无法读取密钥状态。',
  keyStatePending: '已填写新的密钥，保存后生效。',
  clearStoredKey: '清除已保存的密钥',
  clearingStoredKey: '正在清除…',
  baseUrlLabel: 'Base URL',
  baseUrlHint: '留空使用默认地址；末尾的斜杠会自动去除。',
  overriddenBadge: '已在设置中覆盖',
  useDefaultBaseUrl: '改用默认地址',
  invalidBaseUrl: '请输入以 http:// 或 https:// 开头的有效地址（不含查询串或片段），或留空以使用默认地址。',
  effectiveBaseUrl: '当前生效地址：',
  readOnly: '当前部署的配置为只读，无法在此修改 Base URL。',
  loading: '正在读取配置…',
  unavailable: 'MemOS 配置当前不可用：宿主没有提供该插件的配置。',
  save: '保存',
  saving: '正在保存…',
  discard: '放弃更改',
  saved: '已保存。',
  keyCleared: '已清除保存的密钥。',
  saveRejected: '宿主未接受本次保存（配置可能已在别处修改）。已重新读取最新配置，你的草稿仍保留。',
  saveFailed: '保存失败，草稿已保留，请重试。',
  keySaveRejected: '宿主未接受此 API Key（请检查凭据引用名是否有效）。草稿密钥已保留。',
  keySetFailed: '保存 API Key 失败，草稿密钥已保留，请重试。',
  clearFailed: '清除已保存的密钥失败，请重试。',
  advancedFootnote: '召回、同步、过滤与超时等参数仍在 cordis.patch.yml 中配置，修改后无需重启即可生效。',
};

const KEY_STATE_KEYS: Record<MemosKeyState, DictKey> = {
  loading: 'keyStateLoading',
  unconfigured: 'keyStateUnconfigured',
  stored: 'keyStateStored',
  environment: 'keyStateEnvironment',
  literal: 'keyStateLiteral',
  unavailable: 'keyStateUnavailable',
};

const FAILURE_KEYS: Record<MemosSettingsFailure, DictKey> = {
  rejected: 'saveRejected',
  saveFailed: 'saveFailed',
  keyRejected: 'keySaveRejected',
  keySaveFailed: 'keySetFailed',
  clearFailed: 'clearFailed',
};

/** `scripts/check.mjs` 会在运行时校验两套字典的 key 集合完全一致。 */
const dictionaries: Record<'en' | 'zh', Record<DictKey, string>> = { en, zh };

const inputStyle: CSSProperties = {
  boxSizing: 'border-box',
  width: '100%',
  height: 34,
  padding: '0 12px',
  borderWidth: '0.5px',
  borderStyle: 'solid',
  borderColor: 'var(--dsw-alias-border-l4, var(--dsw-alias-border-l1))',
  borderRadius: 8,
  background: 'var(--dsw-alias-bg-layer-3, var(--dsw-alias-bg-layer-1))',
  font: 'inherit',
  fontSize: 13,
  lineHeight: 1.5,
  color: 'var(--dsw-alias-label-primary)',
};

const styles = {
  badge: {
    padding: '1px 8px',
    borderRadius: 999,
    background: 'var(--dsw-alias-bg-layer-2)',
    color: 'var(--dsw-alias-label-secondary)',
    fontSize: 11,
    lineHeight: '16px',
  },
  page: {
    display: 'flex',
    flexDirection: 'column',
    gap: 20,
    width: '100%',
    maxWidth: 720,
    boxSizing: 'border-box',
    color: 'var(--dsw-alias-label-primary)',
  },
  pageHeader: { display: 'flex', flexDirection: 'column', gap: 6 },
  pageTitle: {
    margin: 0,
    fontSize: 16,
    lineHeight: '24px',
    fontWeight: 500,
    color: 'var(--dsw-alias-label-primary)',
  },
  pageLead: {
    margin: 0,
    fontSize: 14,
    lineHeight: '22px',
    color: 'var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))',
  },
  statusText: {
    margin: 0,
    fontSize: 13,
    lineHeight: 1.6,
    color: 'var(--dsw-alias-label-secondary)',
  },
  noticeBox: {
    margin: 0,
    padding: '10px 12px',
    border: '0.5px solid var(--dsw-alias-border-l2, var(--dsw-alias-border-l1))',
    borderRadius: 8,
    background: 'var(--dsw-alias-bg-layer-2)',
    color: 'var(--dsw-alias-label-secondary)',
    fontSize: 13,
    lineHeight: 1.6,
  },
  form: { display: 'flex', flexDirection: 'column', gap: 16 },
  fieldGroup: { display: 'flex', flexDirection: 'column' },
  field: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-start',
    gap: 6,
    padding: '14px 0',
  },
  fieldDivider: {
    borderTop: '0.5px solid var(--dsw-alias-border-l2, var(--dsw-alias-border-l1))',
  },
  labelRow: {
    display: 'flex',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    width: '100%',
  },
  label: {
    fontSize: 13,
    fontWeight: 500,
    lineHeight: 1.5,
    color: 'var(--dsw-alias-label-primary)',
  },
  input: inputStyle,
  inputInvalid: {
    ...inputStyle,
    borderColor: 'var(--dsw-alias-state-error-primary, var(--dsw-alias-label-error, #cf222e))',
  },
  inputDisabled: {
    color: 'var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))',
    cursor: 'default',
  },
  hint: {
    margin: 0,
    fontSize: 12,
    lineHeight: 1.55,
    color: 'var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))',
  },
  pending: {
    margin: 0,
    fontSize: 12,
    lineHeight: 1.5,
    color: 'var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary))',
  },
  error: {
    margin: 0,
    fontSize: 12,
    lineHeight: 1.5,
    color: 'var(--dsw-alias-state-error-primary, var(--dsw-alias-label-error, #cf222e))',
  },
  success: {
    fontSize: 12,
    lineHeight: 1.5,
    color: 'var(--dsw-alias-state-success-primary, #1a7f37)',
  },
  code: {
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
    fontSize: 12,
    padding: '1px 4px',
    borderRadius: 4,
    background: 'var(--dsw-alias-bg-layer-2)',
  },
  footer: {
    display: 'flex',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  primaryButton: {
    appearance: 'none',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    border: '1px solid transparent',
    borderRadius: 8,
    padding: '5px 14px',
    font: 'inherit',
    fontSize: 13,
    lineHeight: 1.5,
    cursor: 'pointer',
    background: 'var(--dsw-alias-label-primary)',
    color: 'var(--dsw-alias-bg-layer-3, #ffffff)',
  },
  secondaryButton: {
    appearance: 'none',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    border: '0.5px solid var(--dsw-alias-border-l3, var(--dsw-alias-border-l1))',
    borderRadius: 8,
    padding: '5px 12px',
    font: 'inherit',
    fontSize: 13,
    lineHeight: 1.5,
    background: 'transparent',
    color: 'var(--dsw-alias-label-primary)',
    cursor: 'pointer',
  },
  linkButton: {
    appearance: 'none',
    border: 'none',
    background: 'none',
    padding: 0,
    font: 'inherit',
    fontSize: 12,
    lineHeight: 1.5,
    color: 'var(--dsw-alias-link, var(--dsw-alias-brand-primary))',
    cursor: 'pointer',
  },
  buttonDisabled: { opacity: 0.4, cursor: 'default' },
  footnote: {
    margin: 0,
    fontSize: 12,
    lineHeight: 1.6,
    color: 'var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))',
  },
} satisfies Record<string, CSSProperties>;

const keyStatusStyles: Record<MemosKeyState, CSSProperties> = {
  loading: styles.hint,
  unconfigured: styles.hint,
  unavailable: styles.hint,
  environment: styles.hint,
  stored: {
    ...styles.hint,
    color: 'var(--dsw-alias-state-success-primary, var(--dsw-alias-label-secondary))',
  },
  literal: {
    ...styles.hint,
    color: 'var(--dsw-alias-state-warn-label, var(--dsw-alias-label-secondary))',
  },
};

export function apply(ctx: MemosClientContext): void {
  ctx.effect(() => ctx.locale.register(NAMESPACE, 'en', dictionaries.en));
  ctx.effect(() => ctx.locale.register(NAMESPACE, 'zh', dictionaries.zh));

  const t: (key: DictKey) => string = ctx.locale.bind(NAMESPACE);
  // 每次快照变化（切换语言或晚到的字典）都会触发重渲染；t 读取当前活动语言。
  const subscribe = (onChange: () => void): (() => void) => ctx.locale.subscribe(onChange);
  const getSnapshot = (): LocaleSnapshot => ctx.locale.getSnapshot();

  // 设置页依赖宿主配置表单、设置镜像与凭据远端；它们任一缺失或重启时只是暂时不挂载设置页。
  ctx.inject?.(['configForms', 'remote', 'remote:credentials'], (scope) => {
    const configForms = scope.configForms;
    const remote = scope.remote;
    if (!configForms || !remote) return;

    const controller = new MemosSettingsController({
      form: configForms.get(NAMESPACE),
      mirror: configForms.describe(),
      credentials: remote.credentials,
    });

    scope.effect(() => () => {
      controller.dispose();
    });
    scope.effect(() => remote.$on('credentials/reference-updated', (ref) => {
      controller.handleCredentialUpdated(ref);
    }));
    scope.effect(() => scope.on?.('connection/reset', () => {
      controller.reconnect();
    }) ?? (() => {}));

    function MemosSettingsPage() {
      const keyId = useId();
      const baseId = useId();
      useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
      const view = useSyncExternalStore(
        controller.subscribe,
        controller.getSnapshot,
        controller.getSnapshot,
      );

      const baseDisabled = !view.writable || view.saving || view.clearing;
      const baseInputStyle = view.baseURLInvalid
        ? styles.inputInvalid
        : (baseDisabled ? { ...styles.input, ...styles.inputDisabled } : styles.input);
      const keyInputStyle = view.keyEditable
        ? styles.input
        : { ...styles.input, ...styles.inputDisabled };
      const discardDisabled = !view.dirty || view.saving || view.clearing;
      const saveDisabled = !view.canSave;
      const keyDescribedBy = `${keyId}-status ${keyId}-hint`;
      const baseDescribedBy = view.baseURLInvalid
        ? `${baseId}-error ${baseId}-hint`
        : `${baseId}-hint`;
      const clearVisible = view.keyState === 'stored' && (view.keyClearable || view.clearing);

      return (
        <div style={styles.page}>
          <div style={styles.pageHeader}>
            <h2 style={styles.pageTitle}>{t('heading')}</h2>
            <p style={styles.pageLead}>{t('settingsDescription')}</p>
          </div>

          {view.status === 'loading' ? (
            <p role="status" style={styles.statusText}>{t('loading')}</p>
          ) : null}
          {view.status === 'unavailable' ? (
            <p role="status" style={styles.noticeBox}>{t('unavailable')}</p>
          ) : null}

          {view.status === 'ready' ? (
            <form
              noValidate
              style={styles.form}
              onSubmit={(event) => {
                event.preventDefault();
                void controller.save();
              }}
            >
              {!view.writable ? <p style={styles.noticeBox}>{t('readOnly')}</p> : null}

              <div style={styles.fieldGroup}>
                <div style={styles.field}>
                  <label htmlFor={keyId} style={styles.label}>{t('apiKeyLabel')}</label>
                  <input
                    id={keyId}
                    type="password"
                    autoComplete="new-password"
                    spellCheck={false}
                    value={view.apiKeyDraft}
                    placeholder={view.keyState === 'unconfigured' || view.keyState === 'literal'
                      ? t('apiKeyPlaceholder')
                      : t('apiKeyPlaceholderReplace')}
                    disabled={!view.keyEditable}
                    aria-describedby={keyDescribedBy}
                    onChange={(event) => {
                      controller.editApiKey(event.target.value);
                    }}
                    style={keyInputStyle}
                  />
                  <p
                    id={`${keyId}-status`}
                    role="status"
                    style={keyStatusStyles[view.keyState]}
                  >
                    {t(KEY_STATE_KEYS[view.keyState])}
                  </p>
                  {view.keyDirty ? <p style={styles.pending}>{t('keyStatePending')}</p> : null}
                  {clearVisible ? (
                    <button
                      type="button"
                      disabled={!view.keyClearable}
                      style={view.keyClearable
                        ? styles.secondaryButton
                        : { ...styles.secondaryButton, ...styles.buttonDisabled }}
                      onClick={() => {
                        void controller.clearStoredKey();
                      }}
                    >
                      {view.clearing ? t('clearingStoredKey') : t('clearStoredKey')}
                    </button>
                  ) : null}
                  <p id={`${keyId}-hint`} style={styles.hint}>
                    {t('apiKeyHint')}
                    <code style={styles.code}>{view.credentialRef}</code>
                  </p>
                </div>

                <div style={{ ...styles.field, ...styles.fieldDivider }}>
                  <div style={styles.labelRow}>
                    <label htmlFor={baseId} style={styles.label}>{t('baseUrlLabel')}</label>
                    {view.baseURLOverridden ? (
                      <span style={styles.badge}>{t('overriddenBadge')}</span>
                    ) : null}
                    {view.baseURLOverridden && view.writable && view.baseURLDraft !== ''
                      ? (
                        <button
                          type="button"
                          disabled={view.saving || view.clearing}
                          style={view.saving || view.clearing
                            ? { ...styles.linkButton, ...styles.buttonDisabled }
                            : styles.linkButton}
                          onClick={() => {
                            controller.setBaseURLToDefault();
                          }}
                        >
                          {t('useDefaultBaseUrl')}
                        </button>
                      )
                      : null}
                  </div>
                  <input
                    id={baseId}
                    type="text"
                    inputMode="url"
                    autoComplete="off"
                    spellCheck={false}
                    value={view.baseURLDraft}
                    placeholder={view.defaultBaseURL}
                    disabled={baseDisabled}
                    aria-invalid={view.baseURLInvalid ? true : undefined}
                    aria-describedby={baseDescribedBy}
                    onChange={(event) => {
                      controller.editBaseURL(event.target.value);
                    }}
                    style={baseInputStyle}
                  />
                  {view.baseURLInvalid ? (
                    <p id={`${baseId}-error`} role="alert" style={styles.error}>
                      {t('invalidBaseUrl')}
                    </p>
                  ) : null}
                  <p id={`${baseId}-hint`} style={styles.hint}>{t('baseUrlHint')}</p>
                  <p style={styles.hint}>
                    {t('effectiveBaseUrl')}
                    <code style={styles.code}>{view.baseURL}</code>
                  </p>
                </div>
              </div>

              <div style={styles.footer}>
                <button
                  type="submit"
                  disabled={saveDisabled}
                  style={saveDisabled
                    ? { ...styles.primaryButton, ...styles.buttonDisabled }
                    : styles.primaryButton}
                >
                  {view.saving ? t('saving') : t('save')}
                </button>
                <button
                  type="button"
                  disabled={discardDisabled}
                  style={discardDisabled
                    ? { ...styles.secondaryButton, ...styles.buttonDisabled }
                    : styles.secondaryButton}
                  onClick={() => {
                    controller.discard();
                  }}
                >
                  {t('discard')}
                </button>
                {view.notice === 'saved' ? (
                  <span role="status" style={styles.success}>{t('saved')}</span>
                ) : null}
                {view.notice === 'keyCleared' ? (
                  <span role="status" style={styles.success}>{t('keyCleared')}</span>
                ) : null}
              </div>

              {view.failure ? (
                <p role="alert" style={styles.error}>
                  {t(FAILURE_KEYS[view.failure])}
                  {view.failureDetail ? ` (${view.failureDetail})` : ''}
                </p>
              ) : null}
            </form>
          ) : null}

          <p style={styles.footnote}>{t('advancedFootnote')}</p>
        </div>
      );
    }

    // 只有宿主镜像里出现 dsh-memos 命名空间时才挂载设置页；两者都会随插件卸载自动撤销。
    scope.effect(() => configForms.whileServed([NAMESPACE], () =>
      scope.slots.inject('settings.section', () =>
        scope.slots.register(
          {
            name: 'settings.section',
            id: SETTINGS_SECTION,
            order: SETTINGS_ORDER,
            label: () => t('heading'),
            locale: NAMESPACE,
          },
          MemosSettingsPage,
        ),
      )));

    controller.start();
  });
}
