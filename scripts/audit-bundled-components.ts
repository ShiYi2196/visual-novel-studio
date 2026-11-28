import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { digest, inside, regular, templates } from './lib/bundled-components-fixture';
import { extensionFixtureDirectory } from './lib/retired-extension-fixtures';
import { templateFixtureDirectory } from './lib/retired-template-fixtures';
import { parseExtensionManifest } from '../src/core/extensions';
import { projectSchema, type UiComponent } from '../src/core/model';

const root = await fs.realpath(fileURLToPath(new URL('..', import.meta.url)));
const evidence = inside(root, 'artifacts', 'bundled-components-2026-11-27');
const validation = inside(evidence, 'validation');
const before = inside(evidence, 'before');
const previous: Record<string, string> = {
  'templates/aihong/project.vns.json': '2b27b0f010066b0e507249b3698a2215b80849b00f17416f6dc158a818cc8697',
  'templates/studio-martial-growth/project.vns.json': 'e27b07b8a7e24edee62e9905c19bc99d8fc7178de3f98387cc0f8b6a95ab6d16',
  'templates/studio-neutral/project.vns.json': '47d8b99a2f753a1459584896226e8f5b9364a496f5fa314e37f08048579247c4',
  'templates/studio-wayfarer/project.vns.json': '1a68e9d789297d1ca11e3baea3147e62e1e4a35c2949fe2ab0bca060dacd17bf',
  'extensions/studio.attribute-check/extension.vns.json': '4de98314c0f3b3121adc50a1f8b0634d011388582f7ab24ad720acd89c183da2',
  'extensions/studio.attribute-check/project.vns.json': 'e703cd5a1fc7ea2581da3cb0aef6dd542c07303fa205f071618e3ef3d77c90e7',
  'extensions/studio.martial-growth/extension.vns.json': '1beeab036629d9c661287aaf1d812976d671d294f1b4aa67108b807b2de2f4c5',
  'extensions/studio.martial-growth/project.vns.json': 'cf3b28acd5cb904ac3f4113bbee4bbc37d86abde5913777c975f858083ba0059',
  'extensions/studio.neutral/extension.vns.json': '174644061c619edc2b780ee8d01a22942fc5ca7ef6bb0427e9de8cae78e5e5fe',
  'extensions/studio.neutral/project.vns.json': 'cfebb90d9e91a6e6df516964a6ff47e41383471b599ae8025b581965a7f3913b',
  'extensions/studio.wayfarer/extension.vns.json': '970dbab9396f7ff276d0aa9b23455be21967d4877bb767fb1c74b506661db27f',
  'extensions/studio.wayfarer/project.vns.json': '3139ad02340532f352b726991300f39e9adb161cb63d423d15281cc26376fb2b',
  'extensions/studio.wayfarer-kit/extension.vns.json': '37ec61e7c9399d201e306d6b23e26d7aa3238393212739651ccf3f389233dfc2',
  'extensions/studio.wayfarer-kit/project.vns.json': 'ff6629efc0685c2f2412436033ab8a5010c8e6e571b49de74e6962ad771aaff6',
};
const extensions = ['studio.attribute-check', 'studio.martial-growth', 'studio.neutral', 'studio.wayfarer', 'studio.wayfarer-kit'];
const resources = [...templates.map(id => ({ kind: 'templates' as const, id })), ...extensions.map(id => ({ kind: 'extensions' as const, id }))];
const sourceDirectory = (kind: typeof resources[number]['kind'], id: string) => kind === 'extensions' ? extensionFixtureDirectory(root, id) : templateFixtureDirectory(root, id);
const resourceFiles = Object.keys(previous).map(file => {
  const [kind, id, name] = file.split('/');
  assert.ok(kind === 'templates' || kind === 'extensions');
  return path.relative(root, inside(sourceDirectory(kind, id), name)).replaceAll('\\', '/');
});
const desktopFiles = ['main.cjs', 'preload.cjs', 'image-metadata-worker.cjs', 'editor-plugin-worker.cjs'].map(file => `dist-desktop/${file}`);
type Files = Record<string, string>;

async function checkedDirectory(directory: string) {
  const info = await fs.lstat(directory);
  assert.ok(info.isDirectory() && !info.isSymbolicLink(), directory);
  assert.equal(path.relative(directory, await fs.realpath(directory)), '', directory);
  return directory;
}

const relative = (base: string, file: string) => path.relative(base, file).replaceAll('\\', '/');
const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';
async function tree(directory: string): Promise<string[]> {
  const files: string[] = [];
  for (const entry of await fs.readdir(await checkedDirectory(directory), { withFileTypes: true })) {
    const file = inside(directory, entry.name);
    assert.ok(!entry.isSymbolicLink(), file);
    if (entry.isDirectory()) files.push(...await tree(file));
    else { assert.ok(entry.isFile(), file); files.push(relative(root, file)); }
  }
  return files;
}

async function fingerprint(base: string, files: readonly string[]): Promise<Files> {
  const results: [string, string][] = [];
  for (const file of [...new Set(files)].sort()) {
    try { results.push([file, await digest(await regular(inside(base, file)))]); }
    catch (error) { if (!missing(error)) throw error; }
  }
  return Object.fromEntries(results);
}

function compare(expected: Files, actual: Files) {
  return [...new Set([...Object.keys(expected), ...Object.keys(actual)])].sort().flatMap(file => expected[file] === actual[file] ? [] : [{ file,
    type: expected[file] === undefined ? 'added' : actual[file] === undefined ? 'missing' : 'changed', expected: expected[file] ?? null, actual: actual[file] ?? null }]);
}

async function loadJson(file: string): Promise<unknown> { return JSON.parse(await fs.readFile(await regular(file), 'utf8')); }

async function readFingerprint(file: string): Promise<Files> {
  const document = await loadJson(inside(validation, file));
  assert.ok(document && typeof document === 'object' && !Array.isArray(document));
  for (const [key, hash] of Object.entries(document)) {
    const parts = key.split('/');
    assert.ok(parts.every(part => part && part !== '..' && part !== '.' && !/[\\:]/.test(part)), key);
    assert.ok(typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash), key);
  }
  return document as Files;
}

async function writeReport(file: string, value: unknown, options: { exclusive?: boolean } = {}) {
  const location = inside(validation, file);
  if (!options.exclusive) await regular(location).catch(error => { if (!missing(error)) throw error; });
  await fs.writeFile(location, JSON.stringify(value, null, 2) + '\n', { flag: options.exclusive ? 'wx' : 'w' });
  console.log(location);
}

const count = (components: readonly UiComponent[]) => ({
  components: components.length,
  objects: components.filter(part => part.objectRoot).length,
  members: components.filter(part => part.objectId).length,
  flat: components.filter(part => !part.objectRoot && !part.objectId).length,
  oldBehaviors: components.reduce((total, part) => total + (part.scriptBehaviors?.filter(behavior => !behavior.definition).length ?? 0), 0),
  definitionMounts: components.reduce((total, part) => total + (part.scriptBehaviors?.filter(behavior => behavior.definition).length ?? 0), 0),
  directSystemText: components.filter(part => part.kind === 'text' && part.binding !== undefined).length,
  controllerRoutes: components.reduce((total, part) => total + (part.controller?.routes.length ?? 0), 0),
});
type Counts = ReturnType<typeof count>;
function total(scopes: readonly Counts[]): Counts {
  const counts = count([]);
  for (const scope of scopes) for (const key of Object.keys(counts) as (keyof Counts)[]) counts[key] += scope[key];
  return counts;
}

async function inventory() {
  const scanned = await Promise.all(resources.map(async ({ kind, id }) => {
    const dir = sourceDirectory(kind, id), file = inside(dir, 'project.vns.json');
    const raw = await fs.readFile(await regular(file));
    const sha256 = createHash('sha256').update(raw).digest('hex');
    const project = projectSchema.parse(JSON.parse(raw.toString('utf8')));
    const manifest = kind === 'extensions' ? parseExtensionManifest(await loadJson(inside(dir, 'extension.vns.json'))) : undefined;
    if (manifest) { assert.equal(manifest.id, id); assert.equal(manifest.project, sha256, id); }
    const groups = {
      base: [{ id: 'base', ...count(project.ui.components) }],
      variants: (project.ui.instances ?? []).map(item => ({ id: item.id, ...count(item.components) })),
      custom: project.ui.customPages.map(item => ({ id: item.id, ...count(item.components) })),
      prefabs: (project.ui.prefabs ?? []).map(item => ({ id: item.id, revision: item.revision, ...count(item.components) })),
      baselines: (project.ui.prefabInstances ?? []).map(item => ({ id: item.id, prefabId: item.prefabId, pageId: item.pageId, revision: item.baseline.revision, ...count(item.baseline.components) })),
    };
    return { kind, id, directory: relative(root, dir), schemaVersion: project.schemaVersion, projectVersion: project.version, extensionVersion: manifest?.version,
      extensionFormat: manifest?.formatVersion, sha256, defines: [...project.blueprints, ...(project.timelinePresets ?? [])].filter(graph => graph.componentDefinition).length,
      groups, totals: total(Object.values(groups).flat()) };
  }));
  return { resources: scanned, totals: Object.fromEntries((['base', 'variants', 'custom', 'prefabs', 'baselines'] as const).map(key => {
    const items = scanned.flatMap(item => item.groups[key]);
    return [key, { scopes: items.length, ...total(items) }];
  })), combined: total(scanned.map(item => item.totals)) };
}

async function allFingerprints() {
  const sourcePaths = [...resourceFiles, 'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'tsconfig.json', 'vite.config.ts', 'index.html'];
  const errors: string[] = [];
  for (const directory of ['src', 'scripts', 'tests']) {
    const files = await tree(inside(root, directory)).catch(error => { if (missing(error)) return []; throw error; });
    if (!files.length) errors.push(`源码目录缺失或为空：${directory}`);
    sourcePaths.push(...files);
  }
  const assets = (await tree(inside(root, 'dist', 'assets')).catch(error => { if (missing(error)) return []; throw error; })).filter(file => /\.(?:js|css)$/.test(file));
  const buildPaths = ['dist/index.html', ...desktopFiles, ...assets];
  const [source, build] = await Promise.all([fingerprint(root, sourcePaths), fingerprint(root, buildPaths)]);
  const entry = await fs.readFile(await regular(inside(root, 'dist', 'index.html')), 'utf8').catch(error => { if (missing(error)) return ''; throw error; });
  const referenced = [...entry.matchAll(/(?:src|href)=["']\.\/(assets\/[a-z0-9_./-]+\.(?:js|css))["']/gi)].map(match => `dist/${match[1]}`);
  errors.push(...sourcePaths.filter(file => !source[file]).map(file => `缺少源码：${file}`),
    ...[...new Set([...buildPaths, ...referenced])].filter(file => !build[file]).map(file => `缺少构建产物：${file}`));
  if (!referenced.some(file => file.endsWith('.js')) || !referenced.some(file => file.endsWith('.css'))) errors.push('构建入口未同时引用渲染器 JS 和 CSS。');
  return { source, build, errors };
}

const [mode, ...extra] = process.argv.slice(2);
assert.ok(!extra.length && ['freeze', 'verify', 'inventory'].includes(mode), '用法：tsx scripts/audit-bundled-components.ts freeze|verify|inventory');
await checkedDirectory(evidence);
await checkedDirectory(before);
await fs.mkdir(validation).catch(error => { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; });
await checkedDirectory(validation);
const old = await fingerprint(before, Object.keys(previous)), oldMismatches = compare(previous, old);
if (mode === 'inventory') {
  const result = await inventory();
  const problems = result.resources.flatMap(({ kind, id, totals }) => (['flat', 'oldBehaviors', 'directSystemText'] as const)
    .filter(key => totals[key] !== 0).map(key => `${kind}/${id}: ${key}=${totals[key]}`));
  const ok = !problems.length && !oldMismatches.length;
  await writeReport('resource-inventory.json', { ok, ...result, problems, before: { count: Object.keys(old).length, files: old, mismatches: oldMismatches } });
  if (!ok) { console.error(JSON.stringify({ problems, oldMismatches }, null, 2)); process.exitCode = 1; }
} else {
  const { source, build, errors } = await allFingerprints();
  if (mode === 'freeze') {
    assert.deepEqual(oldMismatches, [], '备份原件指纹不符');
    assert.deepEqual(errors, [], '无法冻结不完整的源码或构建');
    for (const file of ['source-fingerprint.json', 'build-fingerprint.json']) {
      const exists = await fs.lstat(inside(validation, file)).then(() => true, error => { if (missing(error)) return false; throw error; });
      assert.equal(exists, false, `${file} 已存在；请保留原冻结证据，不覆盖。`);
    }
    await writeReport('source-fingerprint.json', source, { exclusive: true });
    await writeReport('build-fingerprint.json', build, { exclusive: true });
  } else {
    const [frozenSource, frozenBuild] = await Promise.all([readFingerprint('source-fingerprint.json'), readFingerprint('build-fingerprint.json')]);
    const mismatches = { source: compare(frozenSource, source), build: compare(frozenBuild, build), before: oldMismatches };
    const ok = !errors.length && Object.values(mismatches).every(items => !items.length);
    const result = { ok, counts: { source: Object.keys(source).length, build: Object.keys(build).length, before: Object.keys(old).length }, mismatches, errors };
    await writeReport('fingerprint-verification.json', result);
    if (!ok) { console.error(JSON.stringify({ mismatches, errors }, null, 2)); process.exitCode = 1; }
  }
}
