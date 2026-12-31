import { describe, expect, it } from 'vitest';
import { DEFAULT_API_KEY_ENV, DEFAULT_BASE_URL } from '../../src/shared/defaults.ts';
import {
  MemosSettingsController,
  SETTINGS_NAMESPACE,
  isValidBaseURL,
  normalizeBaseURLInput,
  type MemosConfigForm,
  type MemosConfigFormSnapshot,
  type MemosCredentialInfo,
  type MemosCredentialsRemote,
  type MemosRemoteResult,
  type MemosSettingsDescribeFace,
  type MemosSettingsDescribeSnapshot,
  type MemosSettingsOp,
  type MemosSettingsValues,
} from '../../src/client/settings-model.ts';

const CUSTOM = 'https://memory.example.com/api/openmem/v1';
const OK: MemosRemoteResult<void> = { ok: true, value: undefined };

interface HarnessOptions {
  user?: Record<string, unknown>;
  baseConfig?: Record<string, unknown>;
  writable?: boolean;
  status?: MemosConfigFormSnapshot['status'];
  literalKey?: boolean;
  credential?: MemosCredentialInfo;
  autoStart?: boolean;
}

interface Behaviour {
  mutate: (ops: readonly MemosSettingsOp[], revision: number | undefined) => Promise<boolean>;
  set: (ref: string, value: string) => Promise<MemosRemoteResult<void>>;
  unset: (ref: string) => Promise<MemosRemoteResult<void>>;
  describe: (refs: string[]) => Promise<MemosRemoteResult<Record<string, MemosCredentialInfo>>>;
}

/** 让已经排队的 Promise 回调全部跑完（测试里的 fake 都是立即 settle 的）。 */
async function flush(): Promise<void> {
  for (let index = 0; index < 8; index += 1) await Promise.resolve();
}

function createHarness(options: HarnessOptions = {}) {
  const baseConfig: Record<string, unknown> = {
    apiKeyEnv: DEFAULT_API_KEY_ENV,
    baseURL: DEFAULT_BASE_URL,
    ...(options.baseConfig ?? {}),
  };
  let user: Record<string, unknown> = { ...(options.user ?? {}) };
  let writable = options.writable ?? true;
  let revision = 7;
  const status = options.status ?? 'ready';

  const calls = {
    mutate: [] as { ops: readonly MemosSettingsOp[]; revision: number | undefined }[],
    set: [] as { ref: string; value: string }[],
    unset: [] as string[],
    describe: [] as string[][],
  };

  const formListeners = new Set<() => void>();
  let formSnapshot: MemosConfigFormSnapshot;

  function buildFormSnapshot(): MemosConfigFormSnapshot {
    if (status !== 'ready') {
      return {
        status,
        value: undefined,
        base: undefined,
        user: undefined,
        revision: undefined,
        writable,
      };
    }
    return {
      status: 'ready',
      value: { ...baseConfig, ...user } as MemosSettingsValues,
      base: { ...baseConfig },
      user: { ...user },
      revision,
      writable,
    };
  }

  function publishForm(): void {
    formSnapshot = buildFormSnapshot();
    for (const listener of [...formListeners]) listener();
  }

  function applyMutation(ops: readonly MemosSettingsOp[], expectedRevision: number | undefined): boolean {
    if (expectedRevision !== undefined && expectedRevision !== revision) return false;
    for (const op of ops) {
      const field = op.path[0];
      if (field === undefined) continue;
      if (op.op === 'set') {
        user = { ...user, [field]: op.value };
      } else {
        const next = { ...user };
        delete next[field];
        user = next;
      }
    }
    revision += 1;
    publishForm();
    return true;
  }

  formSnapshot = buildFormSnapshot();
  const form: MemosConfigForm = {
    getSnapshot: () => formSnapshot,
    subscribe(listener) {
      formListeners.add(listener);
      return () => {
        formListeners.delete(listener);
      };
    },
    mutate(ops, expectedRevision) {
      calls.mutate.push({ ops, revision: expectedRevision });
      return behaviour.mutate(ops, expectedRevision);
    },
  };

  let literalKey = options.literalKey ?? false;
  const mirrorListeners = new Set<() => void>();
  const buildMirrorSnapshot = (): MemosSettingsDescribeSnapshot => ({
    status: 'ready',
    view: {
      namespaces: [{
        ns: SETTINGS_NAMESPACE,
        secrets: [{ path: ['apiKey'], set: literalKey }],
      }],
    },
    error: null,
  });
  let mirrorSnapshot = buildMirrorSnapshot();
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

  let credential: MemosCredentialInfo = {
    configured: false,
    writable: true,
    ...(options.credential ?? {}),
  };

  const behaviour: Behaviour = {
    mutate: async (ops, expectedRevision) => applyMutation(ops, expectedRevision),
    describe: async (refs) => ({
      ok: true,
      value: Object.fromEntries(refs.map((ref) => [ref, { ...credential }])),
    }),
    set: async () => {
      credential = { configured: true, source: 'file', writable: true };
      return OK;
    },
    unset: async () => {
      if (credential.source !== 'file') {
        return { ok: false, error: { message: 'no stored credential' } };
      }
      credential = { configured: false, writable: true };
      return OK;
    },
  };

  const credentials: MemosCredentialsRemote = {
    describe(refs) {
      calls.describe.push([...refs]);
      return behaviour.describe(refs);
    },
    set(ref, value) {
      calls.set.push({ ref, value });
      return behaviour.set(ref, value);
    },
    unset(ref) {
      calls.unset.push(ref);
      return behaviour.unset(ref);
    },
  };

  const controller = new MemosSettingsController({ form, mirror, credentials });
  if (options.autoStart !== false) controller.start();

  return {
    controller,
    calls,
    behaviour,
    applyMutation,
    form: {
      setWritable(next: boolean): void {
        writable = next;
        publishForm();
      },
      setUser(next: Record<string, unknown>): void {
        user = { ...next };
        publishForm();
      },
      bumpRevision(): void {
        revision += 1;
        publishForm();
      },
    },
    mirror: {
      setLiteral(next: boolean): void {
        literalKey = next;
        mirrorSnapshot = buildMirrorSnapshot();
        for (const listener of [...mirrorListeners]) listener();
      },
    },
    credentials: {
      setInfo(next: MemosCredentialInfo): void {
        credential = next;
      },
    },
  };
}

describe('base URL validation', () => {
  it('normalizes blank input to the default and strips trailing slashes', () => {
    expect(normalizeBaseURLInput('')).toBe(DEFAULT_BASE_URL);
    expect(normalizeBaseURLInput('   ')).toBe(DEFAULT_BASE_URL);
    expect(normalizeBaseURLInput(`  ${CUSTOM}///  `)).toBe(CUSTOM);
    expect(normalizeBaseURLInput(`  ${DEFAULT_BASE_URL}/  `)).toBe(DEFAULT_BASE_URL);
  });

  it('accepts http/https endpoints without query string or fragment', () => {
    expect(isValidBaseURL(DEFAULT_BASE_URL)).toBe(true);
    expect(isValidBaseURL('http://localhost:8080/openmem')).toBe(true);
    expect(isValidBaseURL('ftp://memory.example.com/api')).toBe(false);
    expect(isValidBaseURL('memory.example.com/api')).toBe(false);
    expect(isValidBaseURL('https://memory.example.com/api?token=1')).toBe(false);
    expect(isValidBaseURL('https://memory.example.com/api#frag')).toBe(false);
    expect(isValidBaseURL('https://memory.example.com/api path')).toBe(false);
    expect(isValidBaseURL('')).toBe(false);
  });
});

describe('initial state', () => {
  it('reads the credential state after start and keeps save disabled until something changes', async () => {
    const harness = createHarness();
    expect(harness.controller.getSnapshot().keyState).toBe('loading');
    expect(harness.controller.getSnapshot().canSave).toBe(false);
    await flush();

    const view = harness.controller.getSnapshot();
    expect(view.status).toBe('ready');
    expect(view.keyState).toBe('unconfigured');
    expect(view.keyEditable).toBe(true);
    expect(view.keyClearable).toBe(false);
    expect(view.keyDirty).toBe(false);
    expect(view.baseURLDraft).toBe('');
    expect(view.baseURL).toBe(DEFAULT_BASE_URL);
    expect(view.baseURLOverridden).toBe(false);
    expect(view.credentialRef).toBe(DEFAULT_API_KEY_ENV);
    expect(harness.calls.describe).toEqual([[DEFAULT_API_KEY_ENV]]);

    await harness.controller.save();
    expect(harness.calls.mutate).toHaveLength(0);
    expect(harness.calls.set).toHaveLength(0);
  });
});

describe('editing and saving the base URL', () => {
  it('saves a normalized custom endpoint as a single set op fenced by the snapshot revision', async () => {
    const harness = createHarness();
    await flush();

    harness.controller.editBaseURL(`  ${CUSTOM}//  `);
    let view = harness.controller.getSnapshot();
    expect(view.baseURLDirty).toBe(true);
    expect(view.dirty).toBe(true);
    expect(view.canSave).toBe(true);
    expect(view.baseURLInvalid).toBe(false);

    await harness.controller.save();
    expect(harness.calls.mutate).toEqual([
      { ops: [{ op: 'set', path: ['baseURL'], value: CUSTOM }], revision: 7 },
    ]);
    expect(harness.calls.set).toHaveLength(0);

    view = harness.controller.getSnapshot();
    expect(view.notice).toBe('saved');
    expect(view.baseURLDraft).toBe(CUSTOM);
    expect(view.baseURL).toBe(CUSTOM);
    expect(view.baseURLOverridden).toBe(true);
    expect(view.dirty).toBe(false);
    expect(view.canSave).toBe(false);
    expect(view.failure).toBeNull();
  });

  it('clears a stored override with unset so the default is inherited again', async () => {
    const harness = createHarness({ user: { baseURL: CUSTOM } });
    await flush();
    expect(harness.controller.getSnapshot().baseURLDraft).toBe(CUSTOM);
    expect(harness.controller.getSnapshot().baseURLOverridden).toBe(true);

    harness.controller.editBaseURL('');
    expect(harness.controller.getSnapshot().baseURLDirty).toBe(true);
    expect(harness.controller.getSnapshot().canSave).toBe(true);

    await harness.controller.save();
    expect(harness.calls.mutate[0]?.ops).toEqual([{ op: 'unset', path: ['baseURL'] }]);
    const view = harness.controller.getSnapshot();
    expect(view.baseURLDraft).toBe('');
    expect(view.baseURL).toBe(DEFAULT_BASE_URL);
    expect(view.baseURLOverridden).toBe(false);
    expect(view.notice).toBe('saved');
  });

  it('treats an override equal to the default as removable when the field is cleared', async () => {
    const harness = createHarness({ user: { baseURL: DEFAULT_BASE_URL } });
    await flush();
    expect(harness.controller.getSnapshot().baseURLDraft).toBe(DEFAULT_BASE_URL);
    expect(harness.controller.getSnapshot().baseURLDirty).toBe(false);

    harness.controller.editBaseURL('');
    expect(harness.controller.getSnapshot().baseURLDirty).toBe(true);
    await harness.controller.save();
    expect(harness.calls.mutate[0]?.ops).toEqual([{ op: 'unset', path: ['baseURL'] }]);
    expect(harness.controller.getSnapshot().baseURLOverridden).toBe(false);
  });

  it('resets an edited draft with setBaseURLToDefault and becomes a no-op while read-only', async () => {
    const harness = createHarness({ user: { baseURL: CUSTOM } });
    await flush();

    harness.controller.editBaseURL('https://other.example.com/v1');
    harness.controller.setBaseURLToDefault();
    expect(harness.controller.getSnapshot().baseURLDraft).toBe('');
    expect(harness.controller.getSnapshot().baseURLDirty).toBe(true);

    harness.form.setWritable(false);
    expect(harness.controller.getSnapshot().writable).toBe(false);
    expect(harness.controller.getSnapshot().canSave).toBe(false);
    harness.controller.editBaseURL('https://another.example.com/v1');
    harness.controller.setBaseURLToDefault();
    expect(harness.controller.getSnapshot().baseURLDraft).toBe('');
  });

  it('blocks saving while the settings document is read-only, but still allows saving a key alone', async () => {
    const readOnly = createHarness({ writable: false });
    await flush();
    readOnly.controller.editBaseURL(CUSTOM);
    expect(readOnly.controller.getSnapshot().baseURLDraft).toBe('');
    readOnly.controller.editApiKey('secret');
    expect(readOnly.controller.getSnapshot().canSave).toBe(true);
    await readOnly.controller.save();
    expect(readOnly.calls.mutate).toHaveLength(0);
    expect(readOnly.calls.set).toEqual([{ ref: DEFAULT_API_KEY_ENV, value: 'secret' }]);
    expect(readOnly.controller.getSnapshot().keyState).toBe('stored');

    // 可写时输入的 baseURL 草稿，在文档忽然变只读后不能被静默丢弃：它阻止保存，直到放弃更改。
    const blocked = createHarness();
    await flush();
    blocked.controller.editBaseURL(CUSTOM);
    blocked.controller.editApiKey('secret');
    blocked.form.setWritable(false);
    expect(blocked.controller.getSnapshot().baseURLDirty).toBe(true);
    expect(blocked.controller.getSnapshot().canSave).toBe(false);
    await blocked.controller.save();
    expect(blocked.calls.set).toHaveLength(0);
    blocked.controller.discard();
    expect(blocked.controller.getSnapshot().dirty).toBe(false);
    expect(blocked.controller.getSnapshot().baseURLDraft).toBe('');
  });

  it('drops a draft that matches the baseline and refuses invalid addresses', async () => {
    const harness = createHarness();
    await flush();

    harness.controller.editBaseURL(CUSTOM);
    expect(harness.controller.getSnapshot().dirty).toBe(true);
    harness.controller.editBaseURL('');
    expect(harness.controller.getSnapshot().baseURLDraft).toBe('');
    expect(harness.controller.getSnapshot().dirty).toBe(false);

    for (const invalid of [
      'ftp://memory.example.com/api',
      'https://memory.example.com/api?x=1',
      'https://memory.example.com/api#frag',
      'https://memory.example.com/a b',
      'not a url',
    ]) {
      harness.controller.editBaseURL(invalid);
      const view = harness.controller.getSnapshot();
      expect(view.baseURLInvalid, invalid).toBe(true);
      expect(view.canSave, invalid).toBe(false);
      await harness.controller.save();
    }
    expect(harness.calls.mutate).toHaveLength(0);

    harness.controller.editBaseURL(`${CUSTOM}/`);
    expect(harness.controller.getSnapshot().baseURLInvalid).toBe(false);
    expect(harness.controller.getSnapshot().canSave).toBe(true);
  });
});

describe('saving the API key', () => {
  it('writes a trimmed key to the credential store without touching config', async () => {
    const harness = createHarness();
    await flush();

    harness.controller.editApiKey('  secret-123  ');
    expect(harness.controller.getSnapshot().keyDirty).toBe(true);
    expect(harness.controller.getSnapshot().canSave).toBe(true);

    await harness.controller.save();
    expect(harness.calls.mutate).toHaveLength(0);
    expect(harness.calls.set).toEqual([{ ref: DEFAULT_API_KEY_ENV, value: 'secret-123' }]);
    expect(harness.calls.describe.length).toBeGreaterThanOrEqual(2);

    const view = harness.controller.getSnapshot();
    expect(view.apiKeyDraft).toBe('');
    expect(view.keyState).toBe('stored');
    expect(view.keyClearable).toBe(true);
    expect(view.keyDirty).toBe(false);
    expect(view.notice).toBe('saved');
    expect(view.saving).toBe(false);
  });

  it('commits config before writing the key when both fields changed together', async () => {
    const harness = createHarness();
    await flush();
    const order: string[] = [];
    harness.behaviour.mutate = async (ops, revision) => {
      order.push('mutate');
      return harness.applyMutation(ops, revision);
    };
    harness.behaviour.set = async () => {
      order.push('set');
      harness.credentials.setInfo({ configured: true, source: 'file', writable: true });
      return OK;
    };

    harness.controller.editBaseURL(CUSTOM);
    harness.controller.editApiKey('secret');
    await harness.controller.save();

    expect(order).toEqual(['mutate', 'set']);
    const view = harness.controller.getSnapshot();
    expect(view.baseURL).toBe(CUSTOM);
    expect(view.apiKeyDraft).toBe('');
    expect(view.keyState).toBe('stored');
    expect(view.baseURLDirty).toBe(false);
    expect(view.notice).toBe('saved');
  });

  it('shows environment-provided keys as read-only status', async () => {
    const harness = createHarness({
      credential: { configured: true, source: 'environment', writable: false },
    });
    await flush();

    let view = harness.controller.getSnapshot();
    expect(view.keyState).toBe('environment');
    expect(view.keyEditable).toBe(false);
    expect(view.keyClearable).toBe(false);

    harness.controller.editApiKey('ignored');
    expect(harness.controller.getSnapshot().apiKeyDraft).toBe('');
    await harness.controller.clearStoredKey();
    expect(harness.calls.unset).toHaveLength(0);
  });

  it('disables key input while a literal apiKey is set and drops a staged key when it appears', async () => {
    const harness = createHarness();
    await flush();
    expect(harness.controller.getSnapshot().keyEditable).toBe(true);

    harness.controller.editApiKey('staged');
    expect(harness.controller.getSnapshot().keyDirty).toBe(true);

    harness.mirror.setLiteral(true);
    let view = harness.controller.getSnapshot();
    expect(view.apiKeyDraft).toBe('');
    expect(view.keyState).toBe('literal');
    expect(view.keyEditable).toBe(false);
    expect(view.keyClearable).toBe(false);
    expect(view.canSave).toBe(false);

    harness.controller.editApiKey('ignored');
    expect(harness.controller.getSnapshot().apiKeyDraft).toBe('');

    harness.mirror.setLiteral(false);
    view = harness.controller.getSnapshot();
    expect(view.keyState).toBe('unconfigured');
    expect(view.keyEditable).toBe(true);
  });

  it('lets discard drop staged key and base URL drafts', async () => {
    const harness = createHarness({
      credential: { configured: true, source: 'file', writable: true },
    });
    await flush();

    harness.controller.editApiKey('replacement');
    harness.controller.editBaseURL(CUSTOM);
    let view = harness.controller.getSnapshot();
    expect(view.keyState).toBe('stored');
    expect(view.keyDirty).toBe(true);
    expect(view.keyClearable).toBe(true);

    harness.controller.discard();
    view = harness.controller.getSnapshot();
    expect(view.apiKeyDraft).toBe('');
    expect(view.baseURLDraft).toBe('');
    expect(view.dirty).toBe(false);
    expect(view.canSave).toBe(false);
  });

  it('freezes editing while a save is in flight', async () => {
    const harness = createHarness();
    await flush();
    let release!: (accepted: boolean) => void;
    harness.behaviour.mutate = () => new Promise<boolean>((resolve) => {
      release = resolve;
    });

    harness.controller.editBaseURL(CUSTOM);
    harness.controller.editApiKey('secret');
    const pending = harness.controller.save();
    let view = harness.controller.getSnapshot();
    expect(view.saving).toBe(true);
    expect(view.canSave).toBe(false);
    expect(view.keyEditable).toBe(false);

    harness.controller.editBaseURL('https://ignored.example.com/v1');
    harness.controller.editApiKey('ignored');
    harness.controller.discard();
    await harness.controller.clearStoredKey();
    expect(harness.controller.getSnapshot().baseURLDraft).toBe(CUSTOM);
    expect(harness.controller.getSnapshot().apiKeyDraft).toBe('secret');

    release(false);
    await pending;
    view = harness.controller.getSnapshot();
    expect(view.saving).toBe(false);
    expect(view.failure).toBe('rejected');
    expect(view.baseURLDraft).toBe(CUSTOM);
    expect(view.apiKeyDraft).toBe('secret');
    expect(harness.calls.set).toHaveLength(0);
  });

  it('keeps both drafts when the host rejects the config revision, then succeeds on retry', async () => {
    const harness = createHarness();
    await flush();
    harness.behaviour.mutate = async () => false;
    harness.controller.editBaseURL(CUSTOM);
    harness.controller.editApiKey('secret');

    await harness.controller.save();
    let view = harness.controller.getSnapshot();
    expect(view.failure).toBe('rejected');
    expect(view.failureDetail).toBeNull();
    expect(view.apiKeyDraft).toBe('secret');
    expect(view.baseURLDraft).toBe(CUSTOM);
    expect(view.canSave).toBe(true);
    expect(view.notice).toBeNull();
    expect(harness.calls.set).toHaveLength(0);

    harness.behaviour.mutate = async (ops, revision) => harness.applyMutation(ops, revision);
    await harness.controller.save();
    view = harness.controller.getSnapshot();
    expect(view.notice).toBe('saved');
    expect(view.failure).toBeNull();
    expect(view.apiKeyDraft).toBe('');
    expect(view.baseURL).toBe(CUSTOM);
    expect(view.keyState).toBe('stored');
    expect(view.canSave).toBe(false);
  });

  it('reports transport failures without losing drafts', async () => {
    const harness = createHarness();
    await flush();
    harness.behaviour.mutate = async () => {
      throw new Error('offline');
    };
    harness.controller.editBaseURL(CUSTOM);
    harness.controller.editApiKey('secret');

    await harness.controller.save();
    let view = harness.controller.getSnapshot();
    expect(view.failure).toBe('saveFailed');
    expect(view.failureDetail).toBe('offline');
    expect(view.baseURLDraft).toBe(CUSTOM);
    expect(view.apiKeyDraft).toBe('secret');
    expect(view.saving).toBe(false);
    expect(harness.calls.set).toHaveLength(0);

    harness.behaviour.mutate = async (ops, revision) => harness.applyMutation(ops, revision);
    harness.behaviour.set = async () => ({ ok: false, error: { message: 'invalid reference' } });
    await harness.controller.save();
    view = harness.controller.getSnapshot();
    expect(view.failure).toBe('keyRejected');
    expect(view.failureDetail).toBe('invalid reference');
    expect(view.baseURL).toBe(CUSTOM);
    expect(view.baseURLDraft).toBe(CUSTOM);
    expect(view.baseURLDirty).toBe(false);
    expect(view.apiKeyDraft).toBe('secret');
    expect(view.keyDirty).toBe(true);
    expect(view.canSave).toBe(true);
    expect(view.notice).toBeNull();
  });

  it('reports a thrown credential write without losing the key draft', async () => {
    const harness = createHarness();
    await flush();
    harness.behaviour.set = async () => {
      throw new Error('socket closed');
    };

    harness.controller.editApiKey('secret');
    await harness.controller.save();
    const view = harness.controller.getSnapshot();
    expect(view.failure).toBe('keySaveFailed');
    expect(view.failureDetail).toBe('socket closed');
    expect(view.apiKeyDraft).toBe('secret');
    expect(view.keyDirty).toBe(true);
    expect(view.notice).toBeNull();
  });
});

describe('clearing the stored key', () => {
  it('unsets the stored credential and reports the new state', async () => {
    const harness = createHarness({
      credential: { configured: true, source: 'file', writable: true },
    });
    await flush();
    let view = harness.controller.getSnapshot();
    expect(view.keyState).toBe('stored');
    expect(view.keyClearable).toBe(true);
    expect(view.keyEditable).toBe(true);

    harness.controller.editApiKey('staged');
    await harness.controller.clearStoredKey();
    expect(harness.calls.unset).toEqual([DEFAULT_API_KEY_ENV]);
    view = harness.controller.getSnapshot();
    expect(view.keyState).toBe('unconfigured');
    expect(view.notice).toBe('keyCleared');
    expect(view.clearing).toBe(false);
    expect(view.apiKeyDraft).toBe('staged');
    expect(view.keyDirty).toBe(true);
  });

  it('keeps the stored key and reports failure when unsetting fails', async () => {
    const harness = createHarness({
      credential: { configured: true, source: 'file', writable: true },
    });
    await flush();
    harness.behaviour.unset = async () => ({ ok: false, error: { message: 'locked' } });

    await harness.controller.clearStoredKey();
    const view = harness.controller.getSnapshot();
    expect(view.failure).toBe('clearFailed');
    expect(view.failureDetail).toBe('locked');
    expect(view.keyState).toBe('stored');
    expect(view.keyClearable).toBe(true);
    expect(view.clearing).toBe(false);
    expect(view.notice).toBeNull();
  });
});

describe('credential reference and refresh', () => {
  it('uses apiKeyEnv from the config as the credential reference', async () => {
    const harness = createHarness({ user: { apiKeyEnv: 'TEAM_MEMOS_KEY' } });
    await flush();
    expect(harness.controller.getSnapshot().credentialRef).toBe('TEAM_MEMOS_KEY');
    expect(harness.calls.describe).toEqual([['TEAM_MEMOS_KEY']]);
  });

  it('reloads the credential when apiKeyEnv changes and drops a draft for the old reference', async () => {
    const harness = createHarness();
    await flush();
    harness.controller.editApiKey('old-ref-draft');

    harness.form.setUser({ apiKeyEnv: 'OTHER_MEMOS_KEY' });
    expect(harness.controller.getSnapshot().credentialRef).toBe('OTHER_MEMOS_KEY');
    expect(harness.controller.getSnapshot().apiKeyDraft).toBe('');

    await flush();
    expect(harness.calls.describe.at(-1)).toEqual(['OTHER_MEMOS_KEY']);
    expect(harness.controller.getSnapshot().keyState).toBe('unconfigured');
  });

  it('refreshes only for the current reference and ignores stale describe responses', async () => {
    const harness = createHarness({ autoStart: false });
    let releaseFirst!: (result: MemosRemoteResult<Record<string, MemosCredentialInfo>>) => void;
    let describeCount = 0;
    harness.behaviour.describe = () => {
      describeCount += 1;
      if (describeCount === 1) {
        return new Promise<MemosRemoteResult<Record<string, MemosCredentialInfo>>>((resolve) => {
          releaseFirst = resolve;
        });
      }
      return Promise.resolve({
        ok: true,
        value: {
          [DEFAULT_API_KEY_ENV]: { configured: true, source: 'file', writable: true },
        },
      });
    };

    harness.controller.start();
    expect(harness.controller.getSnapshot().keyState).toBe('loading');
    harness.controller.handleCredentialUpdated(DEFAULT_API_KEY_ENV);
    await flush();
    expect(harness.calls.describe).toEqual([
      [DEFAULT_API_KEY_ENV],
      [DEFAULT_API_KEY_ENV],
    ]);
    expect(harness.controller.getSnapshot().keyState).toBe('stored');

    harness.controller.handleCredentialUpdated('ANOTHER_REF');
    expect(harness.calls.describe).toHaveLength(2);

    // 第一次 describe 的慢响应到达时已经过期，不能覆盖第二次的结果。
    releaseFirst({
      ok: true,
      value: { [DEFAULT_API_KEY_ENV]: { configured: false, writable: true } },
    });
    await flush();
    expect(harness.controller.getSnapshot().keyState).toBe('stored');
  });

  it('shows an unavailable status when credentials cannot be read and recovers on reconnect', async () => {
    const harness = createHarness({ autoStart: false });
    harness.behaviour.describe = async () => ({ ok: false, error: { message: 'bridge offline' } });
    harness.controller.start();
    await flush();
    let view = harness.controller.getSnapshot();
    expect(view.keyState).toBe('unavailable');
    expect(view.keyEditable).toBe(true);
    expect(view.failure).toBeNull();

    harness.credentials.setInfo({ configured: true, source: 'file', writable: true });
    harness.behaviour.describe = async (refs) => ({
      ok: true,
      value: Object.fromEntries(refs.map((ref) => [ref, { configured: true, source: 'file', writable: true }])),
    });
    harness.controller.reconnect();
    await flush();
    view = harness.controller.getSnapshot();
    expect(view.keyState).toBe('stored');
  });

  it('never calls describe for an invalid credential reference', async () => {
    const harness = createHarness({ user: { apiKeyEnv: 'bad ref!' } });
    await flush();
    const view = harness.controller.getSnapshot();
    expect(view.credentialRef).toBe('bad ref!');
    expect(view.keyState).toBe('unavailable');
    expect(view.keyEditable).toBe(true);
    expect(harness.calls.describe).toHaveLength(0);
  });
});

describe('form availability and feedback', () => {
  it('reports loading and unavailable form states without allowing saves', async () => {
    const loading = createHarness({ status: 'loading' });
    let view = loading.controller.getSnapshot();
    expect(view.status).toBe('loading');
    expect(view.keyState).toBe('loading');
    expect(view.baseURLInvalid).toBe(false);
    expect(view.canSave).toBe(false);
    expect(view.keyEditable).toBe(false);
    loading.controller.editApiKey('ignored');
    loading.controller.editBaseURL(CUSTOM);
    expect(loading.controller.getSnapshot().dirty).toBe(false);

    const missing = createHarness({ status: 'unavailable' });
    await flush();
    view = missing.controller.getSnapshot();
    expect(view.status).toBe('unavailable');
    expect(view.keyState).toBe('unavailable');
    expect(view.keyEditable).toBe(false);
    expect(view.canSave).toBe(false);
    await missing.controller.save();
    expect(missing.calls.mutate).toHaveLength(0);
    expect(missing.calls.set).toHaveLength(0);
  });

  it('clears feedback on edit and discard', async () => {
    const harness = createHarness();
    await flush();
    harness.controller.editBaseURL(CUSTOM);
    await harness.controller.save();
    expect(harness.controller.getSnapshot().notice).toBe('saved');

    harness.controller.editApiKey('pending');
    expect(harness.controller.getSnapshot().notice).toBeNull();
    harness.controller.discard();
    const view = harness.controller.getSnapshot();
    expect(view.apiKeyDraft).toBe('');
    expect(view.notice).toBeNull();
    expect(view.baseURLDraft).toBe(CUSTOM);
    expect(view.dirty).toBe(false);
  });
});
