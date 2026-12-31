/**
 * 本地 Vite 预览用的模拟宿主（仅 `pnpm dev`，不进入 dist/client.js）。
 *
 * 它实现 src/client/client.tsx 依赖的最小 DSH 服务面：locale、slots、configForms（内存里的
 * 配置文档 + 设置镜像）与 remote.credentials（内存凭据库 + reference-updated 事件），
 * 再调用真实的 apply()。这样改界面时可以享受 Vite 的 HMR，而不用每次重装插件。
 *
 * URL 查询参数可以设定初始状态，便于截图或手动验证：
 *   ?lang=zh&readonly=1&literal=1&key=stored|env
 */
import { apply } from '../client/client';
import type {
  LocaleSnapshot,
  MemosClientContext,
  MemosLocaleService,
  MemosSlotRegistration,
  MemosSlotsService,
} from '../client/client';
import { DEFAULT_API_KEY_ENV, DEFAULT_BASE_URL } from '../shared/defaults.ts';
import type {
  MemosConfigForm,
  MemosConfigFormSnapshot,
  MemosConfigFormsService,
  MemosCredentialInfo,
  MemosCredentialsRemote,
  MemosRemoteService,
  MemosSettingsDescribeFace,
  MemosSettingsDescribeSnapshot,
  MemosSettingsValues,
} from '../client/settings-model.ts';
import type { ComponentType } from 'react';

export type PreviewLanguage = 'en' | 'zh';
export type PreviewCredentialSource = 'unconfigured' | 'stored' | 'environment';

export interface PreviewUiSnapshot {
  readonly language: PreviewLanguage;
  readonly writable: boolean;
  readonly literalKey: boolean;
  readonly credentialSource: PreviewCredentialSource;
}

export interface PreviewControls {
  setLanguage(language: PreviewLanguage): void;
  setConfigWritable(writable: boolean): void;
  setLiteralKey(literal: boolean): void;
  setCredentialSource(source: PreviewCredentialSource): void;
  simulateExternalChange(): void;
}

export interface PreviewHost {
  readonly Section: ComponentType;
  subscribeUi(listener: () => void): () => void;
  getUiSnapshot(): PreviewUiSnapshot;
  readonly controls: PreviewControls;
}

const NAMESPACE = 'dsh-memos';
const EXTERNAL_BASE_URL = 'https://external.example.com/api/openmem/v1';

const delay = (ms: number): Promise<void> => new Promise((resolve) => {
  setTimeout(resolve, ms);
});

export function createPreviewHost(): PreviewHost {
  const params = new URLSearchParams(window.location.search);
  const keyParam = params.get('key');
  let ui: PreviewUiSnapshot = {
    language: params.get('lang') === 'zh' ? 'zh' : 'en',
    writable: params.get('readonly') !== '1',
    literalKey: params.get('literal') === '1',
    credentialSource: keyParam === 'stored' ? 'stored' : keyParam === 'env' ? 'environment' : 'unconfigured',
  };
  const uiListeners = new Set<() => void>();

  function publishUi(patch: Partial<PreviewUiSnapshot>): void {
    ui = { ...ui, ...patch };
    for (const listener of [...uiListeners]) listener();
  }

  // ---- locale -------------------------------------------------------------
  let active: PreviewLanguage = ui.language;
  const dictionaries: Record<string, Record<string, string>> = {};
  const localeListeners = new Set<() => void>();
  let localeSnapshot: LocaleSnapshot = { active, revision: 0 };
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
      localeListeners.add(listener);
      return () => {
        localeListeners.delete(listener);
      };
    },
    getSnapshot() {
      return localeSnapshot;
    },
  };

  // ---- slots --------------------------------------------------------------
  const registered = new Map<string, () => unknown>();
  const slots: MemosSlotsService = {
    inject(_name, setup) {
      return setup();
    },
    register(options: MemosSlotRegistration, component) {
      registered.set(options.name, component);
      return () => {
        if (registered.get(options.name) === component) registered.delete(options.name);
      };
    },
  };

  // ---- configForms：内存配置文档 + 设置镜像 --------------------------------
  const baseConfig: MemosSettingsValues = { apiKeyEnv: DEFAULT_API_KEY_ENV, baseURL: DEFAULT_BASE_URL };
  let userLayer: Record<string, unknown> = {};
  let revision = 1;
  let configWritable = ui.writable;
  const formListeners = new Set<() => void>();
  let formSnapshot: MemosConfigFormSnapshot;

  function buildFormSnapshot(): MemosConfigFormSnapshot {
    const value: Record<string, unknown> = { ...baseConfig };
    for (const [field, entry] of Object.entries(userLayer)) value[field] = entry;
    return {
      status: 'ready',
      value: value as MemosSettingsValues,
      base: { ...baseConfig },
      user: { ...userLayer },
      revision,
      writable: configWritable,
    };
  }

  function publishForm(): void {
    formSnapshot = buildFormSnapshot();
    for (const listener of [...formListeners]) listener();
  }

  const form: MemosConfigForm = {
    getSnapshot: () => formSnapshot,
    subscribe(listener) {
      formListeners.add(listener);
      return () => {
        formListeners.delete(listener);
      };
    },
    async mutate(ops, expectedRevision) {
      await delay(140);
      if (!configWritable) return false;
      if (expectedRevision !== undefined && expectedRevision !== revision) {
        // 真实 ConfigForm 拒绝后会重读镜像；预览里的快照本来就是最新的，只需通知一次。
        publishForm();
        return false;
      }
      const next: Record<string, unknown> = { ...userLayer };
      for (const op of ops) {
        const field = op.path[0];
        if (field === undefined) continue;
        if (op.op === 'set') next[field] = op.value;
        else delete next[field];
      }
      userLayer = next;
      revision += 1;
      publishForm();
      return true;
    },
  };

  const mirrorListeners = new Set<() => void>();
  let mirrorSnapshot: MemosSettingsDescribeSnapshot;

  function buildMirrorSnapshot(): MemosSettingsDescribeSnapshot {
    return {
      status: 'ready',
      view: {
        namespaces: [{
          ns: NAMESPACE,
          secrets: [{ path: ['apiKey'], set: ui.literalKey }],
        }],
      },
      error: null,
    };
  }

  function publishMirror(): void {
    mirrorSnapshot = buildMirrorSnapshot();
    for (const listener of [...mirrorListeners]) listener();
  }

  const mirror: MemosSettingsDescribeFace = {
    getSnapshot: () => mirrorSnapshot,
    subscribe(listener) {
      mirrorListeners.add(listener);
      return () => {
        mirrorListeners.delete(listener);
      };
    },
    async ensure() {},
  };

  // ---- remote.credentials：内存凭据库 --------------------------------------
  const storedRefs = new Set<string>();
  const envRefs = new Set<string>();
  if (ui.credentialSource === 'stored') storedRefs.add(DEFAULT_API_KEY_ENV);
  if (ui.credentialSource === 'environment') envRefs.add(DEFAULT_API_KEY_ENV);
  const credentialListeners = new Set<(ref: string) => void>();

  function emitCredential(ref: string): void {
    for (const listener of [...credentialListeners]) listener(ref);
  }

  function credentialInfo(ref: string): MemosCredentialInfo {
    if (storedRefs.has(ref)) return { configured: true, source: 'file', writable: true };
    if (envRefs.has(ref)) return { configured: true, source: 'environment', writable: false };
    return { configured: false, writable: true };
  }

  const credentials: MemosCredentialsRemote = {
    async describe(refs) {
      await delay(90);
      const value: Record<string, MemosCredentialInfo> = {};
      for (const ref of refs) value[ref] = credentialInfo(ref);
      return { ok: true, value };
    },
    async set(ref, _value) {
      await delay(140);
      storedRefs.add(ref);
      emitCredential(ref);
      return { ok: true, value: undefined };
    },
    async unset(ref) {
      await delay(140);
      if (!storedRefs.has(ref)) {
        return { ok: false, error: { code: 'not-found', message: 'no stored credential for this reference' } };
      }
      storedRefs.delete(ref);
      emitCredential(ref);
      return { ok: true, value: undefined };
    },
  };

  const remote: MemosRemoteService = {
    credentials,
    $on(_event, listener) {
      credentialListeners.add(listener);
      return () => {
        credentialListeners.delete(listener);
      };
    },
  };

  const configForms: MemosConfigFormsService = {
    get(_entryId) {
      return form;
    },
    describe: () => mirror,
    whileServed(_namespaces, register) {
      // 预览里宿主镜像始终就绪，直接挂载；返回值即撤销函数。
      const dispose = register(new Set([NAMESPACE]));
      return () => {
        dispose();
      };
    },
  };

  // ---- Context ------------------------------------------------------------
  const ctx: MemosClientContext = {
    effect(setup) {
      const dispose = setup();
      if (typeof dispose === 'function') effectDisposers.push(dispose);
    },
    locale,
    slots,
    configForms,
    remote,
    on(_name, _listener) {
      return () => {};
    },
    inject(_deps, callback) {
      callback(ctx);
    },
  };
  const effectDisposers: (() => void)[] = [];

  // ---- 预览控制 ------------------------------------------------------------
  function setLanguage(language: PreviewLanguage): void {
    active = language;
    localeSnapshot = { active, revision: localeSnapshot.revision + 1 };
    for (const listener of [...localeListeners]) listener();
    publishUi({ language });
  }

  function setConfigWritable(writable: boolean): void {
    configWritable = writable;
    publishUi({ writable });
    publishForm();
  }

  function setLiteralKey(literal: boolean): void {
    publishUi({ literalKey: literal });
    publishMirror();
  }

  function setCredentialSource(source: PreviewCredentialSource): void {
    storedRefs.clear();
    envRefs.clear();
    if (source === 'stored') storedRefs.add(DEFAULT_API_KEY_ENV);
    if (source === 'environment') envRefs.add(DEFAULT_API_KEY_ENV);
    publishUi({ credentialSource: source });
    emitCredential(DEFAULT_API_KEY_ENV);
  }

  function simulateExternalChange(): void {
    // 模拟“别处”改了配置：版本与值先在宿主侧变化，但本窗口的表单镜像还没刷新。
    // 下一次保存会带着旧 revision 提交，从而被拒绝并触发重新读取。
    revision += 1;
    userLayer = { ...userLayer, baseURL: EXTERNAL_BASE_URL };
  }

  // 首次渲染前先算好两份快照，再让真实插件入口挂载。
  formSnapshot = buildFormSnapshot();
  mirrorSnapshot = buildMirrorSnapshot();
  apply(ctx);

  const Section = registered.get('settings.section');
  if (!Section) {
    throw new Error('preview host: dsh-memos did not register its settings section');
  }

  return {
    Section: Section as unknown as ComponentType,
    subscribeUi(listener) {
      uiListeners.add(listener);
      return () => {
        uiListeners.delete(listener);
      };
    },
    getUiSnapshot: () => ui,
    controls: {
      setLanguage,
      setConfigWritable,
      setLiteralKey,
      setCredentialSource,
      simulateExternalChange,
    },
  };
}
