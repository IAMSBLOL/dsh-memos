#!/usr/bin/env node
/**
 * dsh-memos 的零框架自检脚本：只依赖 Node 与已安装的 @deepseek-ai/schemastery。
 * 用法：pnpm check（先 tsc 类型检查，再用 tsdown 打包 Host、Vite 打包 Client，最后静态检查并冒烟测试 dist/ 产物）；
 * 也可以先 pnpm build，再直接运行 node scripts/check.mjs。
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const PACKAGE_NAME = '@local/dsh-memos';
const SLOT_NAME = 'conversation.composer.dock';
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
  assert.equal(pkg.version, '0.1.0');
  assert.equal(pkg.private, true);
  assert.equal(pkg.type, 'module');
  assert.equal(pkg.license, 'UNLICENSED');
  assert.equal(pkg.engines?.dsh, '^0.4.0-rc.1');
  assert.equal(pkg.dsh?.bundle?.patch, './cordis.patch.yml');
  assert.equal(pkg.dsh?.client?.platform, 'web');
  assert.equal(pkg.dsh?.client?.immediately, true);
  assert.deepEqual(pkg.dsh?.client?.inject, [
    '@deepseek-ai/dsh-client-ui-conversation',
  ]);
  assert.equal(pkg.dependencies?.['@deepseek-ai/schemastery'], '~3.21.0');
  assert.ok(
    typeof pkg.devDependencies?.typescript === 'string' &&
      pkg.devDependencies.typescript.length > 0,
    'typescript must be a devDependency',
  );
  assert.ok(
    typeof pkg.devDependencies?.['@types/react'] === 'string' &&
      pkg.devDependencies['@types/react'].length > 0,
    '@types/react must be a devDependency',
  );
  assert.ok(
    typeof pkg.devDependencies?.['@types/react-dom'] === 'string' &&
      pkg.devDependencies['@types/react-dom'].length > 0,
    '@types/react-dom must be a devDependency (for the Vite preview app)',
  );
  for (const name of ['react', 'react-dom', 'tsdown', 'vite', '@vitejs/plugin-react']) {
    assert.ok(
      typeof pkg.devDependencies?.[name] === 'string' &&
        pkg.devDependencies[name].length > 0,
      `${name} must be a devDependency (types, bundling and local preview only; plugin runtime comes from DSH)`,
    );
  }
  assert.equal(pkg.scripts?.dev, 'vite');
  assert.equal(pkg.scripts?.build, 'tsdown && vite build');
  assert.equal(pkg.scripts?.typecheck, 'tsc -p tsconfig.json');
  assert.equal(
    pkg.scripts?.check,
    'tsc -p tsconfig.json && tsdown && vite build && node scripts/check.mjs',
  );
});

await check('typescript: tsconfig type-checks ordinary TSX sources without emitting', () => {
  const tsconfig = JSON.parse(read('tsconfig.json'));
  const options = tsconfig.compilerOptions ?? {};
  assert.equal(options.strict, true);
  assert.equal(options.jsx, 'react-jsx');
  assert.equal(options.noEmit, true);
  assert.equal(options.rootDir, undefined, 'tsc must not emit; tsdown and Vite own dist/');
  assert.equal(options.outDir, undefined, 'tsc must not emit; tsdown and Vite own dist/');
  assert.deepEqual(tsconfig.include, ['src']);
  for (const file of [
    'src/index.ts',
    'src/client.tsx',
    'src/main.tsx',
    'src/App.tsx',
    'src/vite-env.d.ts',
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
  assert.match(viteConfig, /entry:\s*['"]src\/client\.tsx['"]/, 'Vite lib entry should be src/client.tsx');
  assert.match(viteConfig, /formats:\s*\[\s*['"]cjs['"]\s*\]/, 'DSH loads a CJS factory bundle');
  assert.match(viteConfig, /['"]react['"]\s*,\s*['"]react\/jsx-runtime['"]/, 'react and react/jsx-runtime must stay external');
  assert.match(viteConfig, /__ModuleLoader__\.load/, 'vite.config.ts should wrap the bundle in the DSH module loader');
  assert.match(read('index.html'), /<script\s+type="module"\s+src="\/src\/main\.tsx"><\/script>/, 'index.html should load src/main.tsx like a standard Vite React app');
  assert.match(read('src/main.tsx'), /createRoot\(document\.getElementById\(['"]root['"]\)!\)/, 'src/main.tsx should mount the preview app');
  assert.match(read('src/App.tsx'), /from ['"]\.\/client['"]/, 'the preview app should exercise the real src/client.tsx');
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
    /^-\s+insert:\s*\r?\n(?:[ \t]*#.*\r?\n|[ \t]*\r?\n)*[ \t]*-[ \t]+id:[ \t]*['"]?dsh-memos['"]?[ \t]*\r?\n[ \t]+name:[ \t]*['"]?@local\/dsh-memos['"]?[ \t]*$/m;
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
      meta.description.includes('memos_ping'),
      `${file}: meta.description should name the memos_ping tool`,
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
  assert.ok(
    locales.en.meta.description.includes('Memos'),
    'en description should name the Memos button',
  );
  assert.ok(
    locales.zh.meta.description.includes('Memos 按钮'),
    'zh description should name the Memos button',
  );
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
  assertNoActiveSvg(icon, 'icon.svg');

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
  assertNoActiveSvg(preview, 'docs/preview.svg');
});

await check('host contract: Config schema, memos_ping tool and cleanup', async () => {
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
  assert.ok(
    Array.isArray(mod.inject) && mod.inject.includes('tools'),
    'Host plugin must inject tools',
  );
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
  const config = valid.value;
  assert.equal(typeof config.greeting, 'string');
  assert.ok(config.greeting.length > 0, 'default greeting must not be empty');
  const invalid = await standard.validate({ greeting: 123 });
  assert.ok(
    invalid.issues && invalid.issues.length > 0,
    'greeting must reject non-string values',
  );

  const cleanups = [];
  const state = { tool: undefined, removed: 0 };
  const ctx = {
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
    tools: {
      register(tool) {
        state.tool = tool;
        return () => {
          state.removed += 1;
        };
      },
    },
  };

  mod.apply(ctx, config);
  assert.equal(cleanups.length, 1, 'Host plugin should register exactly one effect');
  assert.equal(state.tool?.name, 'memos_ping');
  assert.equal(state.tool.parameters?.type, 'object');
  assert.equal(state.tool.output?.schema?.type, 'object');
  assert.equal(typeof state.tool.output.render, 'function');
  assert.equal(typeof state.tool.execute, 'function');

  const result = await state.tool.execute({});
  assert.deepEqual(result, { message: config.greeting });
  const blocks = state.tool.output.render({}, result);
  assert.ok(
    Array.isArray(blocks) && blocks.length === 1,
    'render should return one content block',
  );
  assert.equal(blocks[0].type, 'text');
  assert.equal(blocks[0].text, config.greeting);

  for (const dispose of cleanups) dispose();
  assert.equal(state.removed, 1, 'cleanup must unregister the tool');
});

await check('client contract: module id, dictionaries, slot registration and cleanup', () => {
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
  const lifetime = { locale: 0, slot: 0, inject: 0 };

  const ctx = {
    effect(callback) {
      const dispose = callback();
      assert.equal(
        typeof dispose,
        'function',
        'locale registration must return a disposer',
      );
      cleanups.push(dispose);
      return dispose;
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
        assert.equal(key, SLOT_NAME);
        const dispose = callback();
        assert.equal(
          typeof dispose,
          'function',
          'slot registration must return a disposer',
        );
        const outer = () => {
          lifetime.inject += 1;
          dispose();
        };
        injections.push(outer);
        return outer;
      },
      register(options, component) {
        slotCalls.push({ options, component });
        return () => {
          lifetime.slot += 1;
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
    'client plugin should register exactly one slot occupant',
  );
  const [slot] = slotCalls;
  assert.equal(slot.options.name, SLOT_NAME);
  assert.equal(slot.options.id, NAMESPACE);
  assert.equal(slot.options.order, 5);
  assert.equal(slot.options.label, 'Memos');
  assert.equal(typeof slot.component, 'function', 'slot occupant must be a component function');

  for (const dispose of cleanups) dispose();
  assert.equal(lifetime.locale, 2, 'locale effects must release both dictionaries');
  for (const dispose of injections) dispose();
  assert.equal(lifetime.inject, 1, 'slot injection must be released');
  assert.equal(lifetime.slot, 1, 'slot registration must be released with its injection');
});

console.log('');
if (failures.length > 0) {
  console.error(`${failures.length} check group(s) failed, ${passed} passed.`);
  process.exitCode = 1;
} else {
  console.log(`All ${passed} check groups passed.`);
}
