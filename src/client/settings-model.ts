/**
 * MemOS 设置页的纯逻辑控制器：不依赖 React，也不导入 Host 运行时，
 * 因此可以直接在 Node 里用 vitest 覆盖全部交互路径（见 tests/client/settings-model.spec.ts）。
 *
 * 控制器只读写两样东西：
 * - 设置命名空间 `dsh-memos` 的 `baseURL` 字段（通过宿主 ConfigForm，草稿 + 单次原子 mutate）；
 * - 宿主凭据库里由 `apiKeyEnv` 指向的密钥（只写不读：describe / set / unset，永不回显）。
 *
 * 其余 29 个调优字段、字面 `apiKey` 与 `apiKeyEnv` 本身都不在界面上编辑，
 * 它们继续由 cordis.patch.yml 管理；字面 `apiKey` 是否存在只从设置镜像的 secrets 标志判断。
 */
import { DEFAULT_API_KEY_ENV, DEFAULT_BASE_URL } from '../shared/defaults.ts';

/** 宿主设置命名空间、凭据引用默认前缀与插件入口 id。 */
export const SETTINGS_NAMESPACE = 'dsh-memos';

/** ConfigForm 快照里与本页相关的字段（与 dsh-client-ui-settings 的 ConfigFormSnapshot 结构一致）。 */
export interface MemosSettingsValues {
  apiKeyEnv?: string;
  baseURL?: string;
  [key: string]: unknown;
}

export type MemosConfigStatus = 'loading' | 'ready' | 'unavailable';

export interface MemosConfigFormSnapshot {
  readonly status: MemosConfigStatus;
  readonly value: MemosSettingsValues | undefined;
  readonly base: unknown;
  readonly user: unknown;
  readonly revision: number | undefined;
  readonly writable: boolean;
}

/** 宿主 SettingsPathOpView 的子集：本页只会写 baseURL 一个字符串字段。 */
export type MemosSettingsOp =
  | { op: 'set'; path: string[]; value: string }
  | { op: 'unset'; path: string[] };

/** 宿主 ConfigForm 里本页用到的方法。mutate 返回 false 表示宿主拒绝（例如版本冲突），抛错表示传输失败。 */
export interface MemosConfigForm {
  getSnapshot(): MemosConfigFormSnapshot;
  subscribe(listener: () => void): () => void;
  mutate(ops: readonly MemosSettingsOp[], expectedRevision?: number): Promise<boolean>;
}

export interface MemosSettingsSecret {
  readonly path: readonly string[];
  readonly set: boolean;
}

export interface MemosSettingsNamespace {
  readonly ns: string;
  readonly secrets?: readonly MemosSettingsSecret[];
}

/** 设置镜像快照的子集：只有 namespaces[].secrets 用来判断字面 apiKey 是否被设置。 */
export interface MemosSettingsDescribeSnapshot {
  readonly status: 'idle' | 'loading' | 'ready';
  readonly view?: { readonly namespaces?: readonly MemosSettingsNamespace[] };
  readonly error: string | null;
}

export interface MemosSettingsDescribeFace {
  getSnapshot(): MemosSettingsDescribeSnapshot;
  subscribe(listener: () => void): () => void;
  ensure(options?: { refresh?: boolean }): Promise<void>;
}

/** 宿主 configForms 服务里本页用到的部分。 */
export interface MemosConfigFormsService {
  get(entryId: string): MemosConfigForm;
  describe(): MemosSettingsDescribeFace;
  whileServed(namespaces: readonly string[], register: (served: ReadonlySet<string>) => () => void): () => void;
}

export interface MemosCredentialInfo {
  readonly configured: boolean;
  readonly source?: string;
  readonly writable: boolean;
  readonly masked?: string;
}

/** 宿主 RemoteResult<T> 的结构。 */
export type MemosRemoteResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: { readonly code?: string; readonly message?: string } };

/** 宿主凭据远端（api-remotes 的 remote:credentials）里本页用到的方法。 */
export interface MemosCredentialsRemote {
  describe(refs: string[]): Promise<MemosRemoteResult<Record<string, MemosCredentialInfo>>>;
  set(ref: string, value: string): Promise<MemosRemoteResult<void>>;
  unset(ref: string): Promise<MemosRemoteResult<void>>;
}

export interface MemosRemoteService {
  readonly credentials: MemosCredentialsRemote;
  $on(event: 'credentials/reference-updated', listener: (ref: string) => void): () => void;
}

/** 设置页看到的密钥状态；密钥本身永远不进入快照。 */
export type MemosKeyState =
  | 'loading'
  | 'unconfigured'
  | 'stored'
  | 'environment'
  | 'literal'
  | 'unavailable';

export type MemosSettingsFailure =
  | 'rejected'
  | 'saveFailed'
  | 'keyRejected'
  | 'keySaveFailed'
  | 'clearFailed';

export type MemosSettingsNotice = 'saved' | 'keyCleared';

/** 设置页一次渲染所需的全部状态（只含原始值，React 可用 useSyncExternalStore 直接订阅）。 */
export interface MemosSettingsView {
  readonly status: MemosConfigStatus;
  /** 当前设置文档是否可写（只影响 baseURL）。 */
  readonly writable: boolean;
  /** 当前生效的 baseURL（默认值或覆盖值，已去尾斜杠）。 */
  readonly baseURL: string;
  /** Base URL 输入框里显示的值：未被覆盖且未编辑时为空串（显示默认地址占位符）。 */
  readonly baseURLDraft: string;
  /** 用户层是否显式覆盖了 baseURL。 */
  readonly baseURLOverridden: boolean;
  readonly defaultBaseURL: string;
  readonly apiKeyDraft: string;
  readonly credentialRef: string;
  readonly keyState: MemosKeyState;
  readonly keyEditable: boolean;
  readonly keyClearable: boolean;
  readonly keyDirty: boolean;
  readonly baseURLDirty: boolean;
  readonly baseURLInvalid: boolean;
  readonly dirty: boolean;
  readonly canSave: boolean;
  readonly saving: boolean;
  readonly clearing: boolean;
  readonly failure: MemosSettingsFailure | null;
  readonly failureDetail: string | null;
  readonly notice: MemosSettingsNotice | null;
}

export interface MemosSettingsDeps {
  readonly form: MemosConfigForm;
  readonly mirror: MemosSettingsDescribeFace;
  readonly credentials: MemosCredentialsRemote;
}

const CREDENTIAL_REF_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** 把输入框里的地址归一成实际写入值：空白（含全空格）视为默认地址，去掉末尾斜杠。 */
export function normalizeBaseURLInput(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed === '') return DEFAULT_BASE_URL;
  return trimmed.replace(/\/+$/, '');
}

/** 只接受 http/https 地址，且不带查询串与片段（它们会破坏 /search、/add 的拼接）。 */
export function isValidBaseURL(value: string): boolean {
  if (value === '' || /\s/.test(value)) return false;
  try {
    const url = new URL(value);
    return (url.protocol === 'http:' || url.protocol === 'https:')
      && url.hostname.length > 0
      && url.search === ''
      && url.hash === '';
  } catch {
    return false;
  }
}

function errorMessage(error: unknown): string | null {
  if (error instanceof Error && error.message !== '') return error.message;
  if (typeof error === 'string' && error !== '') return error;
  return null;
}

function sameView(a: MemosSettingsView, b: MemosSettingsView): boolean {
  const keys = Object.keys(a) as (keyof MemosSettingsView)[];
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key]);
}

export class MemosSettingsController {
  private readonly deps: MemosSettingsDeps;
  private readonly listeners = new Set<() => void>();
  private readonly unsubscribers: (() => void)[] = [];
  private formSnap: MemosConfigFormSnapshot;
  private credRef = DEFAULT_API_KEY_ENV;
  private credStatus: 'idle' | 'loading' | 'ready' | 'error' = 'idle';
  private credInfo: MemosCredentialInfo | null = null;
  private credGeneration = 0;
  private baseDraft: string | null = null;
  private keyDraft = '';
  private saving = false;
  private clearing = false;
  private started = false;
  private disposed = false;
  private failure: MemosSettingsFailure | null = null;
  private failureDetail: string | null = null;
  private notice: MemosSettingsNotice | null = null;
  private state: MemosSettingsView;

  constructor(deps: MemosSettingsDeps) {
    this.deps = deps;
    this.formSnap = deps.form.getSnapshot();
    this.credRef = this.refOf(this.formSnap);
    this.state = this.derive();
    this.unsubscribers.push(deps.form.subscribe(() => this.onFormChange()));
    this.unsubscribers.push(deps.mirror.subscribe(() => this.onMirrorChange()));
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly getSnapshot = (): MemosSettingsView => this.state;

  /** 由插件入口调用一次：读取凭据状态并确保设置镜像已加载。 */
  start(): void {
    if (this.started || this.disposed) return;
    this.started = true;
    void this.refreshCredential();
    void this.deps.mirror.ensure().catch(() => {
      // 镜像失败不影响表单本身；ConfigForm 会自行重试，字面 apiKey 标志保持未知（按未设置处理）。
    });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.credGeneration += 1;
    for (const off of this.unsubscribers.splice(0)) off();
    this.listeners.clear();
  }

  /** 用户编辑 Base URL 草稿；传入与当前基线相同的值时收起草稿。 */
  editBaseURL(raw: string): void {
    if (this.saving || this.clearing || this.formSnap.status !== 'ready' || !this.formSnap.writable) return;
    const baseline = this.baseBaseline();
    this.baseDraft = raw === baseline ? null : raw;
    this.clearFeedback();
    this.publish();
  }

  /** 把 Base URL 草稿置为空白，即“改用默认地址”（保存后未覆盖，或被 unset）。 */
  setBaseURLToDefault(): void {
    if (!this.formSnap.writable) return;
    this.editBaseURL('');
  }

  /** 用户输入新的 API Key 草稿；字面 apiKey 生效期间不接受输入。 */
  editApiKey(raw: string): void {
    if (this.saving || this.clearing || !this.state.keyEditable) return;
    this.keyDraft = raw;
    this.clearFeedback();
    this.publish();
  }

  /** 放弃两处草稿与全部提示，恢复到宿主当前状态。 */
  discard(): void {
    if (this.saving || this.clearing) return;
    this.baseDraft = null;
    this.keyDraft = '';
    this.clearFeedback();
    this.publish();
  }

  /** 保存：先按 expectedRevision 原子提交 baseURL，成功后再写入凭据；任一步失败都保留未完成的草稿。 */
  async save(): Promise<void> {
    if (this.saving || this.clearing) return;
    const view = this.state;
    if (!view.canSave) return;

    const ops = this.pendingOps(view);
    const keyToWrite = view.keyDirty ? this.keyDraft.trim() : '';
    const ref = this.credRef;
    const revision = this.formSnap.revision;

    this.failure = null;
    this.failureDetail = null;
    this.notice = null;
    this.saving = true;
    this.publish();
    try {
      if (ops.length > 0) {
        let accepted: boolean;
        try {
          accepted = await this.deps.form.mutate(ops, revision);
        } catch (error) {
          if (!this.disposed) {
            this.failure = 'saveFailed';
            this.failureDetail = errorMessage(error);
          }
          return;
        }
        if (this.disposed) return;
        if (!accepted) {
          this.failure = 'rejected';
          return;
        }
      }
      // 配置侧已接受（或本来就无需写入）：Base URL 草稿归零，展示跟随宿主最新快照。
      this.baseDraft = null;
      if (keyToWrite !== '') {
        let result: MemosRemoteResult<void>;
        try {
          result = await this.deps.credentials.set(ref, keyToWrite);
        } catch (error) {
          if (!this.disposed) {
            this.failure = 'keySaveFailed';
            this.failureDetail = errorMessage(error);
          }
          return;
        }
        if (this.disposed) return;
        if (!result.ok) {
          this.failure = 'keyRejected';
          this.failureDetail = result.error.message ?? null;
          return;
        }
        this.keyDraft = '';
        this.credStatus = 'ready';
        this.credInfo = { configured: true, source: 'file', writable: true };
        this.notice = 'saved';
        this.publish();
        await this.refreshCredential();
      } else {
        this.notice = 'saved';
      }
    } finally {
      if (!this.disposed) {
        this.saving = false;
        this.publish();
      }
    }
  }

  /** 清除宿主凭据库里保存的密钥（立即生效，需用户显式点击；环境提供的密钥不可清除）。 */
  async clearStoredKey(): Promise<void> {
    if (this.saving || this.clearing) return;
    const view = this.state;
    if (!view.keyClearable) return;

    const ref = this.credRef;
    this.failure = null;
    this.failureDetail = null;
    this.notice = null;
    this.clearing = true;
    this.publish();
    try {
      let result: MemosRemoteResult<void>;
      try {
        result = await this.deps.credentials.unset(ref);
      } catch (error) {
        if (!this.disposed) {
          this.failure = 'clearFailed';
          this.failureDetail = errorMessage(error);
        }
        return;
      }
      if (this.disposed) return;
      if (!result.ok) {
        this.failure = 'clearFailed';
        this.failureDetail = result.error.message ?? null;
        return;
      }
      this.notice = 'keyCleared';
      if (this.credRef === ref) {
        this.credStatus = 'ready';
        this.credInfo = { configured: false, writable: this.credInfo?.writable ?? true };
      }
      this.publish();
      await this.refreshCredential();
    } finally {
      if (!this.disposed) {
        this.clearing = false;
        this.publish();
      }
    }
  }

  /** 宿主广播 credentials/reference-updated 时调用：只关心当前引用。 */
  handleCredentialUpdated(ref: string): void {
    if (this.disposed) return;
    if (ref !== this.credRef) return;
    void this.refreshCredential();
  }

  /** 连接重置后重新读取凭据状态（设置镜像由宿主自行刷新）。 */
  reconnect(): void {
    if (this.disposed) return;
    void this.refreshCredential();
  }

  private clearFeedback(): void {
    this.failure = null;
    this.failureDetail = null;
    this.notice = null;
  }

  private onFormChange(): void {
    this.formSnap = this.deps.form.getSnapshot();
    const nextRef = this.refOf(this.formSnap);
    if (nextRef !== this.credRef) {
      // 配置里的凭据引用被外部改了：旧引用下输入的密钥不再适用，重新读取新引用的状态。
      this.credRef = nextRef;
      this.credGeneration += 1;
      this.credStatus = 'idle';
      this.credInfo = null;
      if (!this.saving) this.keyDraft = '';
      this.publish();
      if (!this.disposed) void this.refreshCredential();
      return;
    }
    this.publish();
  }

  private onMirrorChange(): void {
    if (this.hasLiteralKey() && this.keyDraft !== '' && !this.saving) this.keyDraft = '';
    this.publish();
  }

  private async refreshCredential(): Promise<void> {
    const ref = this.credRef;
    const generation = ++this.credGeneration;
    if (!CREDENTIAL_REF_PATTERN.test(ref)) {
      this.credStatus = 'error';
      this.credInfo = null;
      this.publish();
      return;
    }
    this.credStatus = 'loading';
    this.publish();
    let result: MemosRemoteResult<Record<string, MemosCredentialInfo>>;
    try {
      result = await this.deps.credentials.describe([ref]);
    } catch {
      if (this.isStale(generation, ref)) return;
      this.credStatus = 'error';
      this.credInfo = null;
      this.publish();
      return;
    }
    if (this.isStale(generation, ref)) return;
    if (result.ok) {
      this.credInfo = result.value[ref] ?? null;
      this.credStatus = 'ready';
    } else {
      this.credInfo = null;
      this.credStatus = 'error';
    }
    this.publish();
  }

  private isStale(generation: number, ref: string): boolean {
    return this.disposed || generation !== this.credGeneration || ref !== this.credRef;
  }

  private refOf(snapshot: MemosConfigFormSnapshot): string {
    const raw = snapshot.value?.apiKeyEnv;
    if (typeof raw === 'string' && raw.trim() !== '') return raw.trim();
    return DEFAULT_API_KEY_ENV;
  }

  private hasLiteralKey(): boolean {
    const namespaces = this.deps.mirror.getSnapshot().view?.namespaces ?? [];
    const entry = namespaces.find((item) => item.ns === SETTINGS_NAMESPACE);
    return entry?.secrets?.some((secret) => secret.set && secret.path.length === 1 && secret.path[0] === 'apiKey') ?? false;
  }

  private isOverridden(snapshot: MemosConfigFormSnapshot): boolean {
    const user = snapshot.user;
    return typeof user === 'object' && user !== null && Object.prototype.hasOwnProperty.call(user, 'baseURL');
  }

  /** 未被编辑时输入框的基线：有覆盖显示覆盖值（归一后），否则留空显示默认地址占位符。 */
  private baseBaseline(): string {
    const snapshot = this.formSnap;
    if (!this.isOverridden(snapshot)) return '';
    const raw = typeof snapshot.value?.baseURL === 'string' ? snapshot.value.baseURL : '';
    return normalizeBaseURLInput(raw);
  }

  private pendingOps(view: MemosSettingsView): MemosSettingsOp[] {
    if (!view.baseURLDirty || !this.formSnap.writable) return [];
    const candidate = normalizeBaseURLInput(view.baseURLDraft);
    if (candidate === DEFAULT_BASE_URL) {
      // 显式改回默认地址，或清空了一个等于默认值的用户覆盖：用 unset 交还默认值。
      return view.baseURLOverridden ? [{ op: 'unset', path: ['baseURL'] }] : [];
    }
    if (candidate === view.baseURL) return [];
    return [{ op: 'set', path: ['baseURL'], value: candidate }];
  }

  private derive(): MemosSettingsView {
    const snapshot = this.formSnap;
    const status = snapshot.status;
    const prepared: MemosSettingsValues = status === 'ready' ? (snapshot.value ?? {}) : {};
    const effectiveBase = normalizeBaseURLInput(typeof prepared.baseURL === 'string' ? prepared.baseURL : '');
    const overridden = status === 'ready' && this.isOverridden(snapshot);
    const literal = this.hasLiteralKey();
    const baseShown = this.baseDraft ?? (overridden ? effectiveBase : '');
    const candidate = normalizeBaseURLInput(baseShown);
    const baseURLInvalid = !isValidBaseURL(candidate);
    const wantsDefault = candidate === DEFAULT_BASE_URL;
    const baseURLDirty = status === 'ready'
      && (candidate !== effectiveBase || (overridden && wantsDefault && baseShown.trim() === ''));
    const baseURLValid = status === 'ready' && !baseURLInvalid;

    let keyState: MemosKeyState;
    if (status === 'loading') keyState = 'loading';
    else if (status === 'unavailable') keyState = 'unavailable';
    else if (literal) keyState = 'literal';
    else if (this.credStatus === 'ready' && this.credInfo?.configured === true) {
      keyState = this.credInfo.source === 'file' ? 'stored' : 'environment';
    } else if (this.credStatus === 'ready') keyState = 'unconfigured';
    else if (this.credStatus === 'error') keyState = 'unavailable';
    else keyState = 'loading';

    const credentialAllowsWrite = this.credStatus === 'ready'
      ? (this.credInfo?.writable ?? true)
      : this.credStatus === 'error';
    const keyEditable = status === 'ready' && !literal && !this.saving && !this.clearing && credentialAllowsWrite;
    const keyClearable = status === 'ready'
      && !this.saving
      && !this.clearing
      && this.credStatus === 'ready'
      && this.credInfo?.configured === true
      && this.credInfo.source === 'file'
      && this.credInfo.writable === true;
    const keyDirty = this.keyDraft.trim() !== '' && !literal && status === 'ready';
    const baseWritable = status === 'ready' && snapshot.writable;
    const canSave = status === 'ready'
      && !this.saving
      && !this.clearing
      && baseURLValid
      && !(baseURLDirty && !baseWritable)
      && ((baseURLDirty && baseWritable) || (keyDirty && keyEditable));

    return {
      status,
      writable: snapshot.writable,
      baseURL: effectiveBase,
      baseURLDraft: baseShown,
      baseURLOverridden: overridden,
      defaultBaseURL: DEFAULT_BASE_URL,
      apiKeyDraft: this.keyDraft,
      credentialRef: this.credRef,
      keyState,
      keyEditable,
      keyClearable,
      keyDirty,
      baseURLDirty,
      baseURLInvalid: status === 'ready' && baseURLInvalid,
      dirty: baseURLDirty || keyDirty,
      canSave,
      saving: this.saving,
      clearing: this.clearing,
      failure: this.failure,
      failureDetail: this.failureDetail,
      notice: this.notice,
    };
  }

  private publish(): void {
    if (this.disposed) return;
    const next = this.derive();
    if (sameView(next, this.state)) return;
    this.state = next;
    for (const listener of [...this.listeners]) listener();
  }
}
