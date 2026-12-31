#!/usr/bin/env node
/**
 * dsh-memos 的零框架自检脚本：只依赖 Node 与已安装的 @deepseek-ai/schemastery。
 * 用法：pnpm check（先 tsc 类型检查，再用 tsdown 打包 Host、Vite 打包 Client，最后静态检查并冒烟测试 dist/ 产物）；
 * 也可以先 pnpm build 再运行 node scripts/check.mjs，或单独 pnpm test 跑离线单元测试（vitest）。
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const PACKAGE_NAME = '@iamsb/dsh-memos';
const NAMESPACE = 'dsh-memos';

const failures = [];
let passed = 0;

async function check(label, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`ok   ${label}`);
  } catch (error) {
    failures.push({ label, error });
    const message = error instanceof Error ? error.message : String(error);
    console.log(`FAIL ${label}: ${message}`);
  }
}

const read = (path) => readFileSync(join(root, path), 'utf8');
const exists = (path) => existsSync(join(root, path));
const insideRoot = (path) => {
  const rel = relative(root, resolve(root, path));
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
};

function coveredByFiles(file) {
  const entries = Array.isArray(pkg.files) ? pkg.files : [];
  return entries.some((entry) => {
    if (entry === file) return true;
    if (entry.endsWith('/*.json')) {
      const dir = entry.slice(0, -'/*.json'.length);
      return file.startsWith(`${dir}/`) && file.endsWith('.json');
    }
    return file.startsWith(`${entry.replace(/\/$/, '')}/`);
  });
}

function assertNoActiveSvg(svg, label) {
  assert.ok(
    !/<(script|style|text|foreignObject)\b/i.test(svg),
    `${label} must not contain script, style, text or foreignObject`,
  );
  assert.ok(
    !/\son[a-z]+\s*=/i.test(svg),
    `${label} must not contain inline event handlers`,
  );
  assert.ok(
    !/\b(href|src)\s*=/i.test(svg),
    `${label} must not reference external resources`,
  );
}

await check('manifest: package identity, engines and DSH bundle fields', () => {
  assert.equal(pkg.name, PACKAGE_NAME);
  assert.match(pkg.version, /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/, 'package version must be valid semver');
  assert.equal(pkg.publishConfig?.access, 'public');
  assert.equal(pkg.publishConfig?.registry, 'https://registry.npmjs.org/');
  assert.equal(pkg.repository?.url, 'https://github.com/IAMSBLOL/dsh-memos.git');
  assert.notEqual(pkg.private, true, 'package must not be private when publishing');
  assert.equal(pkg.type, 'module');
  assert.equal(pkg.license, 'Apache-2.0');
  assert.equal(pkg.engines?.dsh, '^0.4.0-rc.1');
  assert.equal(pkg.dsh?.bundle?.patch, './cordis.patch.yml');
  assert.equal(pkg.dsh?.client?.platform, 'web');
  assert.equal(pkg.dsh?.client?.immediately, true);
  assert.deepEqual(pkg.dsh?.client?.inject, [
    '@deepseek-ai/dsh-client-locale',
    '@deepseek-ai/dsh-client-ui-settings',
    '@deepseek-ai/dsh-api-remotes',
  ]);
  assert.equal(pkg.dependencies?.['@deepseek-ai/schemastery'], '~3.21.0');
  for (const name of ['react', 'react-dom', '@types/react', '@types/react-dom', 'tsdown', 'vite', '@vitejs/plugin-react', 'typescript', 'vitest']) {
    assert.ok(
      typeof pkg.devDependencies?.[name] === 'string' &&
        pkg.devDependencies[name].length > 0,
      `${name} must be a devDependency (types, tests, bundling and local preview only; plugin runtime comes from DSH)`,
    );
  }
  assert.equal(pkg.scripts?.dev, 'vite');
  assert.equal(pkg.scripts?.build, 'tsdown && vite build');
  assert.equal(pkg.scripts?.prepare, 'pnpm run build');
  assert.equal(pkg.scripts?.test, 'vitest run');
  assert.equal(pkg.scripts?.typecheck, 'tsc -p tsconfig.json');
  assert.equal(pkg.scripts?.changeset, 'changeset');
  assert.equal(pkg.scripts?.version, 'changeset version');
  assert.equal(pkg.scripts?.release, 'pnpm run build && changeset publish');
  assert.equal(pkg.devDependencies?.['@changesets/cli'], '2.31.1');
  assert.equal(pkg.packageManager, 'pnpm@12.31.0');
  assert.equal(
    pkg.scripts?.check,
    'tsc -p tsconfig.json && tsdown && vite build && node scripts/check.mjs',
  );
});

await check('typescript: tsconfig type-checks src and tests without emitting', () => {
  const tsconfig = JSON.parse(read('tsconfig.json'));
  const options = tsconfig.compilerOptions ?? {};
  assert.equal(options.strict, true);
  assert.equal(options.jsx, 'react-jsx');
  assert.equal(options.noEmit, true);
  assert.equal(options.allowImportingTsExtensions, true);
  assert.equal(options.rootDir, undefined, 'tsc must not emit; tsdown and Vite own dist/');
  assert.equal(options.outDir, undefined, 'tsc must not emit; tsdown and Vite own dist/');
  assert.deepEqual(tsconfig.include, ['src', 'tests']);
  for (const file of [
    'src/host/index.ts',
    'src/client/client.tsx',
    'src/shared/defaults.ts',
    'src/client/settings-model.ts',
    'src/preview/preview-host.ts',
    'src/preview/main.tsx',
    'src/preview/App.tsx',
    'src/preview/vite-env.d.ts',
    'src/host/lifecycle.ts',
    'src/host/config.ts',
    'tests/helpers.ts',
    'tests/host/lifecycle.spec.ts',
    'tests/host/capture.spec.ts',
    'tests/client/settings-model.spec.ts',
    'tsdown.config.ts',
    'vite.config.ts',
    'index.html',
  ]) {
    assert.ok(exists(file), `missing TypeScript source ${file}`);
  }
});

await check('vite: client library build and standard React preview app are wired', () => {
  const viteConfig = read('vite.config.ts');
  assert.match(viteConfig, /from ['"]@vitejs\/plugin-react['"]/, 'vite.config.ts should use @vitejs/plugin-react');
  assert.match(viteConfig, /\bplugins:\s*\[\s*react\(\)\s*\]/, 'vite.config.ts should register the React plugin');
  assert.match(viteConfig, /entry:\s*['"]src\/client\/client\.tsx['"]/, 'Vite lib entry should be src/client/client.tsx');
  assert.match(viteConfig, /formats:\s*\[\s*['"]cjs['"]\s*\]/, 'DSH loads a CJS factory bundle');
  assert.match(viteConfig, /['"]react['"]\s*,\s*['"]react\/jsx-runtime['"]/, 'react and react/jsx-runtime must stay external');
  assert.match(viteConfig, /__ModuleLoader__\.load/, 'vite.config.ts should wrap the bundle in the DSH module loader');
  assert.match(read('index.html'), /<script\s+type="module"\s+src="\/src\/preview\/main\.tsx"><\/script>/, 'index.html should load src/preview/main.tsx like a standard Vite React app');
  assert.match(read('src/preview/main.tsx'), /createRoot\(document\.getElementById\(['"]root['"]\)!\)/, 'src/preview/main.tsx should mount the preview app');
  assert.match(read('src/preview/App.tsx'), /from ['"]\.\/preview-host['"]/, 'the preview app should mount the simulated host');
  assert.match(read('src/preview/preview-host.ts'), /from ['"]\.\.\/client\/client['"]/, 'the preview host should exercise the real src/client/client.tsx');
  const source = read('dist/client.js');
  assert.match(source, /window\.__ModuleLoader__\.load\(/, 'dist/client.js should start with the loader call');
  assert.ok(!/\brequire\(["']react-dom/.test(source), 'dist/client.js must not pull react-dom into the plugin runtime');
});

await check('manifest: exports and files cover every runtime file', () => {
  const expectedExports = {
    '.': './dist/index.js',
    './client': './dist/client.js',
    './package.json': './package.json',
    './icon': './icon.svg',
  };
  for (const [key, value] of Object.entries(expectedExports)) {
    assert.equal(pkg.exports?.[key], value, `exports["${key}"] should be ${value}`);
    assert.ok(exists(value), `missing file for exports["${key}"]: ${value}`);
  }
  assert.equal(pkg.exports?.['./locale/*.json'], './locale/*.json');
  for (const id of ['en', 'zh']) {
    assert.ok(exists(`locale/${id}.json`), `missing locale/${id}.json`);
  }
  for (const file of [
    'dist/index.js',
    'dist/client.js',
    'cordis.patch.yml',
    'locale/en.json',
    'locale/zh.json',
    'docs/DETAIL.md',
    'docs/DETAIL.zh.md',
    'docs/preview.svg',
    'icon.svg',
    'README.md',
    'LICENSE',
    'LICENSE-NOTE.md',
  ]) {
    assert.ok(coveredByFiles(file), `${file} is not packaged by "files"`);
  }
});

await check('syntax: node --check accepts every JS entry', () => {
  for (const file of ['dist/index.js', 'dist/client.js', 'scripts/check.mjs']) {
    const result = spawnSync(process.execPath, ['--check', join(root, file)], {
      encoding: 'utf8',
    });
    assert.equal(
      result.status,
      0,
      `${file} failed node --check:\n${result.stderr || result.stdout}`,
    );
  }
});

await check('patch: cordis.patch.yml inserts the dsh-memos row', () => {
  const patch = read('cordis.patch.yml');
  const pattern =
    /^-\s+insert:\s*\r?\n(?:[ \t]*#.*\r?\n|[ \t]*\r?\n)*[ \t]*-[ \t]+id:[ \t]*['"]?dsh-memos['"]?[ \t]*\r?\n[ \t]+name:[ \t]*['"]?@iamsb\/dsh-memos['"]?[ \t]*$/m;
  assert.match(patch, pattern);
});

await check('metadata: bilingual locale meta and single-image detail docs', () => {
  const locales = {};
  for (const id of ['en', 'zh']) {
    const file = `locale/${id}.json`;
    const data = JSON.parse(read(file));
    locales[id] = data;
    const meta = data.meta;
    assert.ok(meta && typeof meta === 'object', `${file}: meta object is required`);
    assert.ok(
      typeof meta.title === 'string' && meta.title.trim().length > 0,
      `${file}: meta.title is required`,
    );
    assert.ok(
      typeof meta.description === 'string' && meta.description.length >= 60,
      `${file}: meta.description should explain the feature and its limits`,
    );
    assert.ok(
      meta.description.includes('MemOS'),
      `${file}: meta.description should name MemOS`,
    );
    assert.ok(
      typeof meta.detail === 'string' && meta.detail.endsWith('.md'),
      `${file}: meta.detail must point at a markdown file`,
    );
    assert.ok(
      insideRoot(meta.detail) && exists(meta.detail),
      `${file}: meta.detail target ${meta.detail} is missing`,
    );
    const detail = read(meta.detail).trim();
    const lines = detail.split(/\r?\n/).filter((line) => line.trim().length > 0);
    assert.equal(lines.length, 1, `${meta.detail} must contain exactly one image line`);
    const match = /^!\[[^\]]*\]\(([^)]+)\)$/.exec(lines[0]);
    assert.ok(match, `${meta.detail} must be a markdown image line`);
    const imagePath = resolve(dirname(join(root, meta.detail)), match[1]);
    assert.ok(
      insideRoot(imagePath) && existsSync(imagePath),
      `${meta.detail}: image ${match[1]} is missing`,
    );
  }
  assert.notEqual(locales.en.meta.title, locales.zh.meta.title);
});

await check('artwork: icon and preview satisfy SVG constraints', () => {
  const icon = read('icon.svg');
  assert.ok(
    statSync(join(root, 'icon.svg')).size <= 256 * 1024,
    'icon.svg must be at most 256 KiB',
  );
  assert.match(
    icon,
    /<svg\b[^>]*\bwidth="36"[^>]*\bheight="36"[^>]*\bviewBox="0 0 36 36"/,
  );
  assert.match(icon, /<\/svg>\s*$/);
  assertNoSvg(icon, 'icon.svg');

  const preview = read('docs/preview.svg');
  assert.ok(
    statSync(join(root, 'docs/preview.svg')).size <= 1024 * 1024,
    'preview.svg must be at most 1 MiB',
  );
  assert.match(
    preview,
    /<svg\b[^>]*\bwidth="640"[^>]*\bheight="360"[^>]*\bviewBox="0 0 640 360"/,
  );
  assert.match(preview, /<\/svg>\s*$/);
  assertNoSvg(preview, 'docs/preview.svg');
});

await check('host contract: Config schema, lifecycle registration and cleanup', async () => {
  let mod;
  try {
    mod = await import(pathToFileURL(join(root, 'dist/index.js')).href);
  } catch (error) {
    throw new Error(
      `cannot import dist/index.js (run pnpm install && pnpm build first?): ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
  assert.equal(mod.name, 'dsh-memos');
  assert.ok(Array.isArray(mod.inject), 'Host plugin must export an inject array');
  assert.deepEqual(mod.inject, [], 'Host plugin needs no injected services in v1');
  assert.equal(typeof mod.apply, 'function', 'Host plugin must export apply()');

  const schema = mod.Config;
  assert.equal(typeof schema, 'function', 'Config must be a native Schemastery schema');
  const standard = schema?.['~standard'];
  assert.ok(
    standard && typeof standard.validate === 'function',
    'Config must implement the Standard Schema validate contract',
  );

  const valid = await standard.validate({});
  assert.ok(!valid.issues, 'default config must validate');
  const invalid = await standard.validate({ recallEnabled: 'not-a-boolean' });
  assert.ok(
    invalid.issues && invalid.issues.length > 0,
    'recallEnabled must reject non-boolean values',
  );
  const outOfRange = await standard.validate({ searchRetries: 99 });
  assert.ok(
    outOfRange.issues && outOfRange.issues.length > 0,
    'searchRetries must be bounded by the schema',
  );

  const listeners = new Map();
  const cleanups = [];
  const ctx = {
    on(name, listener, options) {
      const entries = listeners.get(name) ?? [];
      const entry = { listener, options };
      entries.push(entry);
      listeners.set(name, entries);
      return () => {
        const list = listeners.get(name) ?? [];
        const index = list.indexOf(entry);
        if (index >= 0) list.splice(index, 1);
      };
    },
    effect(callback) {
      const dispose = callback();
      assert.equal(
        typeof dispose,
        'function',
        'ctx.effect callback must return a cleanup function',
      );
      cleanups.push(dispose);
      return dispose;
    },
    get() { return undefined; },
    logger() { return { warn() {} }; },
  };

  mod.apply(ctx, valid.value);
  assert.equal(cleanups.length, 1, 'Host plugin should register exactly one effect');
  const preStep = listeners.get('agent/pre-step') ?? [];
  assert.equal(preStep.length, 1, 'Host plugin should register one agent/pre-step listener');
  assert.equal(preStep[0].options?.prepend, true, 'agent/pre-step must be registered with { prepend: true }');
  assert.equal((listeners.get('session/event') ?? []).length, 1);
  assert.equal((listeners.get('session/flush') ?? []).length, 1);
  assert.equal((listeners.get('internal/config') ?? []).length, 1);

  await cleanups[0]();
  assert.equal((listeners.get('agent/pre-step') ?? []).length, 0, 'cleanup must unregister agent/pre-step');
  assert.equal((listeners.get('session/event') ?? []).length, 0, 'cleanup must unregister session/event');
  assert.equal((listeners.get('session/flush') ?? []).length, 0, 'cleanup must unregister session/flush');
  await cleanups[0]();
});

await check('client contract: module id, dictionaries, slot registrations and cleanup', () => {
  let definition;
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(value) {
          definition = value;
        },
      },
    },
  };
  vm.runInNewContext(read('dist/client.js'), sandbox, {
    filename: 'dist/client.js',
  });
  assert.equal(
    definition?.id,
    PACKAGE_NAME,
    'client module id must equal the package name',
  );
  assert.equal(typeof definition.factory, 'function');

  const imports = [];
  const unexpectedHook = (name) => () => {
    throw new Error(`${name} must not be called while registering the plugin`);
  };
  const reactStub = {
    useId: unexpectedHook('useId'),
    useState: unexpectedHook('useState'),
    useSyncExternalStore: unexpectedHook('useSyncExternalStore'),
  };
  const jsxRuntimeStub = {
    Fragment: Symbol('Fragment'),
    jsx: () => null,
    jsxs: () => null,
  };
  const plugin = definition.factory((specifier) => {
    imports.push(specifier);
    if (specifier === 'react') return reactStub;
    if (specifier === 'react/jsx-runtime') return jsxRuntimeStub;
    throw new Error(`dist/client.js requested an unexpected module: ${specifier}`);
  });
  assert.deepEqual(
    [...imports].sort(),
    ['react', 'react/jsx-runtime'],
    'dist/client.js may only require react and react/jsx-runtime from the host module table',
  );
  assert.equal(typeof plugin.apply, 'function', 'client plugin must return apply()');
  assert.ok(Array.isArray(plugin.inject), 'client plugin must declare inject');
  assert.deepEqual([...plugin.inject].sort(), ['locale', 'slots']);

  const localeCalls = [];
  const slotCalls = [];
  const injections = [];
  const cleanups = [];
  const lifetime = { locale: 0, sectionInject: 0, sectionSlot: 0, serve: 0 };
  const credentialsCalls = [];
  const mirror = {
    getSnapshot: () => ({
      status: 'ready',
      view: { namespaces: [{ ns: NAMESPACE, secrets: [{ path: ['apiKey'], set: false }] }] },
      error: null,
    }),
    subscribe(listener) {
      assert.equal(typeof listener, 'function');
      return () => {};
    },
    async ensure() {},
  };
  const form = {
    getSnapshot: () => ({
      status: 'ready',
      value: { apiKeyEnv: 'MEMOS_API_KEY', baseURL: 'https://memos.memtensor.cn/api/openmem/v1' },
      base: {},
      user: {},
      revision: 1,
      writable: true,
    }),
    subscribe(listener) {
      assert.equal(typeof listener, 'function');
      return () => {};
    },
    async mutate() {
      return true;
    },
  };

  const ctx = {
    effect(callback) {
      const dispose = callback();
      assert.equal(
        typeof dispose,
        'function',
        'every effect setup must return a disposer',
      );
      cleanups.push(dispose);
      return dispose;
    },
    on(name, listener) {
      assert.equal(name, 'connection/reset');
      assert.equal(typeof listener, 'function');
      return () => {};
    },
    inject(deps, callback) {
      assert.deepEqual(
        [...deps].sort(),
        ['configForms', 'remote', 'remote:credentials'],
        'settings page should wait for configForms, remote and the credentials namespace',
      );
      callback(ctx);
      return () => {};
    },
    configForms: {
      get(entryId) {
        assert.equal(entryId, NAMESPACE);
        return form;
      },
      describe() {
        return mirror;
      },
      whileServed(namespaces, register) {
        assert.deepEqual([...namespaces], [NAMESPACE]);
        const dispose = register(new Set([NAMESPACE]));
        assert.equal(typeof dispose, 'function', 'whileServed register must return a disposer');
        return () => {
          lifetime.serve += 1;
          dispose();
        };
      },
    },
    remote: {
      credentials: {
        async describe(refs) {
          credentialsCalls.push(['describe', [...refs]]);
          const value = {};
          for (const ref of refs) value[ref] = { configured: false, writable: true };
          return { ok: true, value };
        },
        async set(ref, value) {
          credentialsCalls.push(['set', ref, value]);
          return { ok: true, value: undefined };
        },
        async unset(ref) {
          credentialsCalls.push(['unset', ref]);
          return { ok: true, value: undefined };
        },
      },
      $on(event, listener) {
        assert.equal(event, 'credentials/reference-updated');
        assert.equal(typeof listener, 'function');
        return () => {};
      },
    },
    locale: {
      register(ns, locale, dict) {
        localeCalls.push({ ns, locale, dict });
        return () => {
          lifetime.locale += 1;
        };
      },
      bind(ns) {
        assert.equal(ns, NAMESPACE);
        return (key) => `${ns}:${key}`;
      },
      subscribe(onChange) {
        assert.equal(typeof onChange, 'function');
        return () => {};
      },
      getSnapshot() {
        return { active: 'en', locales: [], revision: 0 };
      },
    },
    slots: {
      inject(key, callback) {
        assert.equal(key, 'settings.section', `unexpected slot declaration: ${key}`);
        const dispose = callback();
        assert.equal(
          typeof dispose,
          'function',
          'slot registration must return a disposer',
        );
        let released = false;
        const outer = () => {
          if (released) return;
          released = true;
          lifetime.sectionInject += 1;
          dispose();
        };
        injections.push(outer);
        return outer;
      },
      register(options, component) {
        slotCalls.push({ options, component });
        assert.equal(options.name, 'settings.section', `unexpected slot registration: ${options.name}`);
        return () => {
          lifetime.sectionSlot += 1;
        };
      },
    },
  };

  plugin.apply(ctx);
  assert.equal(localeCalls.length, 2, 'client plugin should register two dictionaries');
  for (const call of localeCalls) assert.equal(call.ns, NAMESPACE);
  assert.deepEqual(
    localeCalls.map((call) => call.locale).sort(),
    ['en', 'zh'],
  );

  const byLocale = Object.fromEntries(
    localeCalls.map((call) => [call.locale, call.dict]),
  );
  const enKeys = Object.keys(byLocale.en).sort();
  const zhKeys = Object.keys(byLocale.zh).sort();
  assert.deepEqual(enKeys, zhKeys, 'en and zh dictionaries must expose the same keys');
  for (const [locale, dict] of Object.entries(byLocale)) {
    for (const [key, value] of Object.entries(dict)) {
      assert.equal(typeof value, 'string', `${locale}.${key} must be a string`);
      assert.ok(value.trim().length > 0, `${locale}.${key} must not be empty`);
    }
  }
  const source = read('dist/client.js');
  const usedKeys = new Set(
    [...source.matchAll(/\bt\((['"])([^'"]+)\1\)/g)].map((match) => match[2]),
  );
  assert.ok(usedKeys.size > 0, 'dist/client.js should look up translated copy with t(...)');
  for (const key of usedKeys) {
    assert.ok(enKeys.includes(key), `dist/client.js uses unknown dictionary key: ${key}`);
  }

  assert.equal(
    slotCalls.length,
    1,
    'client plugin should register only the settings section (no composer dock UI)',
  );
  const sectionSlot = slotCalls.find((call) => call.options.name === 'settings.section');
  assert.ok(sectionSlot, 'settings.section must be registered when the host serves configForms');
  assert.equal(sectionSlot.options.id, 'memos');
  assert.equal(sectionSlot.options.order, 40);
  assert.equal(typeof sectionSlot.options.label, 'function', 'settings nav label must follow the active locale');
  assert.equal(sectionSlot.options.locale, NAMESPACE);
  assert.equal(typeof sectionSlot.component, 'function', 'settings page must be a component function');

  for (const dispose of cleanups) dispose();
  assert.equal(lifetime.locale, 2, 'locale effects must release both dictionaries');
  assert.equal(lifetime.serve, 1, 'whileServed effect must be released');
  for (const dispose of injections) dispose();
  assert.equal(lifetime.sectionInject, 1, 'settings slot injection must be released');
  assert.equal(lifetime.sectionSlot, 1, 'settings registration must be released with its injection');
});

await check('repository: tests, provenance, license and docs are present', () => {
  assert.equal(pkg.devDependencies?.vitest?.length > 0, true);
  for (const file of [
    '.changeset/config.json',
    '.github/workflows/ci.yml',
    '.github/workflows/release.yml',
    'tests/helpers.ts',
    'tests/host/lifecycle.spec.ts',
    'tests/host/capture.spec.ts',
    'tests/host/config.spec.ts',
    'tests/host/recall.spec.ts',
    'tests/client/settings-model.spec.ts',
    'tests/host/payloads.spec.ts',
    'tests/host/memos-cloud.contract.spec.ts',
    'tests/host/core/filter.spec.ts',
    'tests/host/core/memos-client.spec.ts',
    'tests/host/core/payloads.spec.ts',
    'tests/host/core/recall-projection.spec.ts',
    'src/host/core/README.md',
    'src/host/core/index.ts',
    'src/host/core/memos-client.ts',
    'LICENSE',
    'LICENSE-NOTE.md',
  ]) {
    assert.ok(exists(file), `missing repository file ${file}`);
  }
  const readme = read('README.md');
  assert.ok(readme.includes('## 实机冒烟'), 'README.md must document live smoke testing');
  assert.ok(readme.includes('## 发布（维护者）'), 'README.md must document the release process');
  const coreReadme = read('src/host/core/README.md');
  assert.ok(coreReadme.includes('Apache-2.0'), 'src/host/core/README.md must state the upstream license');
  assert.ok(coreReadme.includes('packages/core'), 'src/host/core/README.md must name the upstream source');
  const license = read('LICENSE');
  assert.ok(license.includes('Apache License') && license.includes('Version 2.0'), 'LICENSE must be the Apache-2.0 text');
  const note = read('LICENSE-NOTE.md');
  assert.ok(note.includes('Apache-2.0'), 'LICENSE-NOTE.md must state the license of inlined code');
});

function assertNoSvg(svg, label) {
  assertNoActiveSvg(svg, label);
}

console.log('');
if (failures.length > 0) {
  console.error(`${failures.length} check group(s) failed, ${passed} passed.`);
  process.exitCode = 1;
} else {
  console.log(`All ${passed} check groups passed.`);
}
