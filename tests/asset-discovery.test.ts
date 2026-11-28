import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import nodeFs, { promises as fs } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import os from 'node:os';
import { PNG } from 'pngjs';
import { createProject } from '../src/core/model';
import { AssetDiscovery, assetDiscoveryInputSchema } from '../src/desktop/asset-discovery';
import { assetDiscoveryInput, discoveredAssetChanges } from '../src/core/asset-library';
import { extensionMediaPath } from '../src/core/extension-package';
import { importAssetPaths, parseAssetImportOptions } from '../src/desktop/asset-import';
import { assetSourcePath, saveProject, loadProject } from '../src/desktop/project-store';
import { resourcePathLedger, type ResourcePathLedger } from '../src/desktop/resource-paths';
import { setSharedExtensionMediaResolver } from '../src/desktop/shared-extension-media';
import { mergeImportedAssets } from '../src/renderer/AssetImportContext';
import { applyUiDraft } from '../src/core/ui-draft';

const png = (color: number) => { const p = new PNG({ width: 4, height: 6 }); p.data.fill(color); return PNG.sync.write(p); };
test('background discovery only transports resource data and does not restore a concurrently removed asset', () => {
  const project = createProject();
  project.assets.push({ id: 'removed', name: '旧图', kind: 'image', path: 'assets/old.png' });
  const input = assetDiscoveryInputSchema.parse(assetDiscoveryInput(project));
  assert.equal('nodes' in input || 'scriptText' in input || 'ui' in input, false);
  assert.equal(assetDiscoveryInputSchema.safeParse(project).success, false);
  assert.equal(assetDiscoveryInputSchema.safeParse({ ...input, resourceSettings: { directory: '../outside' } }).success, false);
  const added = { id: 'new', name: '新图', kind: 'image' as const, path: 'assets/new.png' };
  const changes = discoveredAssetChanges(input, { ...input, assets: [...input.assets, added] });
  project.assets = [];
  mergeImportedAssets(project, changes);
  assert.deepEqual(project.assets, [added]);
});

test('discovers project media in configured resources and game folders without moving files, importing scripts or duplicating companions', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vns-discovery-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const project = createProject(); project.resourceSettings = { directory: 'media', importMode: 'reference', syncFolders: false };
  const paths = ['media/人物/新立绘.png', 'game/images/背景.png', 'game/audio/music.ogg', 'loose.png', 'game/loose.png', 'game/fonts/font.ttf'];
  for (const [i, relative] of paths.entries()) { const file = path.join(root, relative); await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, png(i + 1)); }
  await fs.mkdir(path.join(root, 'media/cache')); await fs.writeFile(path.join(root, 'media/cache/ignore.png'), png(50));
  await fs.writeFile(path.join(root, 'media/ignore.rpy'), 'must not execute');
  await fs.writeFile(path.join(root, 'media/duplicate.png'), png(1));
  await fs.writeFile(path.join(root, 'media/atlas.png'), png(55));
  project.assets.push({ id: 'spine', name: 'spine', kind: 'spine', path: 'media/actor.json', spine: { version: '4.2', atlasPath: 'media/actor.atlas', pages: [{ name: 'atlas.png', path: 'media/atlas.png', width: 4, height: 6 }], animations: [], skins: [], bounds: { x: 0, y: 0, width: 4, height: 6 } } });
  const discovery = new AssetDiscovery();
  const next = await discovery.scan(root, project);
  assert.ok(next); assert.equal(next.assets.length, 7);
  assert.ok(next.assets.slice(1).every(a => !a.externalPath && !a.path.includes('ignore')));
  for (const relative of paths) await fs.access(path.join(root, relative));
  assert.equal(await discovery.scan(root, next), undefined);
  assert.equal(await discovery.scan(root, project), undefined, 'undo does not immediately reimport discovered files');
  const file = path.join(root, 'project.vns.json');
  // The companion fixture only needs a source file to survive project save.
  await fs.writeFile(path.join(root, 'media/actor.json'), '{}');
  await fs.writeFile(path.join(root, 'media/actor.atlas'), 'atlas.png');
  await saveProject(file, next);
  assert.equal((await loadProject(file)).project.assets.length, 7);
});

test('incomplete images are retried after decoding becomes possible', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vns-discovery-retry-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.writeFile(path.join(root, 'copying.jpg'), 'partial');
  const discovery = new AssetDiscovery(), project = createProject();
  assert.equal(await discovery.scan(root, project, () => ({ width: 0, height: 0 })), undefined);
  const next = await discovery.scan(root, project, () => ({ width: 8, height: 12 }));
  assert.equal(next?.assets[0].width, 8); assert.equal(next?.assets[0].height, 12);
});

test('external picker imports obey copy/reference, filter type, enforce single and return existing IDs for duplicate selection', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vns-picker-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const source = path.join(root, 'icon.PNG'), wrong = path.join(root, 'sound.ogg');
  await fs.writeFile(source, png(70)); await fs.writeFile(wrong, 'audio');
  for (const mode of ['copy', 'reference'] as const) {
    const project = createProject(); project.resourceSettings = { directory: 'media', importMode: mode };
    const dir = path.join(root, mode), options = parseAssetImportOptions({ single: true, extensions: ['PNG'] });
    const imported = await importAssetPaths(dir, project, [wrong, source], options);
    assert.equal(imported.report.imported, 1); assert.equal(imported.report.skipped, 1);
    const asset = imported.project.assets[0]; assert.deepEqual(imported.report.assetIds, [asset.id]);
    assert.equal(asset.externalPath, mode === 'reference' ? source : undefined);
    assert.deepEqual(await fs.readFile(assetSourcePath(dir, asset)), png(70));
    if (mode === 'reference') await assert.rejects(fs.access(path.join(dir, asset.path)), { code: 'ENOENT' });
    const duplicate = await importAssetPaths(dir, imported.project, [source], options);
    assert.deepEqual(duplicate.report.assetIds, [asset.id]); assert.equal(duplicate.report.duplicates, 1);
  }
  assert.throws(() => parseAssetImportOptions({ extensions: ['../png.png'] }));
});

test('resource merges preserve concurrent story and UI draft edits', () => {
  const base = createProject(), imported = structuredClone(base), current = structuredClone(base), ui = structuredClone(base);
  imported.assets.push({ id: 'new', name: '新图', kind: 'image', path: 'assets/new.png' });
  current.name = '并发改名'; ui.ui.accent = '#123456';
  mergeImportedAssets(current, imported);
  const working = applyUiDraft(current, { base, value: ui });
  assert.equal(working.name, '并发改名'); assert.equal(working.ui.accent, '#123456');
  assert.equal(working.assets[0].id, 'new');
});

test('PNG imports and discovery retain worker metadata without decoding again on the main thread', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vns-png-metadata-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const sources = [path.join(root, 'opaque.png'), path.join(root, 'transparent.png'), path.join(root, 'other.jpg')];
  await fs.writeFile(sources[0], png(255)); await fs.writeFile(sources[1], png(0)); await fs.writeFile(sources[2], 'native decoder fixture');
  const measured: string[] = [];
  const measure = (file: string) => { measured.push(file); return { width: 8, height: 12 }; };
  const imported = await importAssetPaths(path.join(root, 'project'), createProject(), sources, {}, measure);
  assert.equal(imported.report.imported, 3); assert.deepEqual(imported.report.errors, []);
  assert.deepEqual(measured, [sources[2]]);
  assert.deepEqual(imported.project.assets.slice(0, 2).map(asset => [asset.width, asset.height, asset.visibleBounds]), [
    [4, 6, { x: 0, y: 0, width: 4, height: 6 }], [4, 6, undefined],
  ]);
  measured.length = 0;
  const discovered = await new AssetDiscovery().scan(root, createProject(), measure);
  assert.equal(discovered?.assets.length, 3); assert.deepEqual(measured, [sources[2]]);
  assert.equal(discovered.assets.find(asset => asset.name === 'transparent')?.visibleBounds, undefined);
});
test('a file that saving moved into a category folder is not imported again from the editor copy taken before the save', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vns-discovery-moved-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const stale = createProject(); stale.assets.push({ id: 'qa_image', name: '验收图片', kind: 'image', path: 'assets/image.png' });
  const moved = 'assets/未分类/验收图片.png';
  await fs.mkdir(path.join(root, path.dirname(moved)), { recursive: true }); await fs.writeFile(path.join(root, moved), png(9));
  const saved = { ...stale, assets: [{ ...stale.assets.at(-1)!, path: moved }] };
  assert.equal((await new AssetDiscovery().scan(root, stale))?.assets.length, stale.assets.length + 1, 'without the saved copy the moved file looks new');
  assert.equal(await new AssetDiscovery().scan(root, stale, undefined, saved), undefined);
});

async function scanFixture(context: TestContext, name: string) {
  const parent = await fs.realpath(os.tmpdir());
  const root = await fs.mkdtemp(path.join(parent, `vns-discovery-${name}-`));
  const identity = await fs.lstat(root);
  context.after(async () => {
    assert.equal(path.dirname(root), parent);
    assert.equal(await fs.realpath(root), root);
    const current = await fs.lstat(root);
    assert.ok(current.isDirectory() && !current.isSymbolicLink() && current.dev === identity.dev && current.ino === identity.ino);
    await fs.rm(root, { recursive: true, force: false });
  });
  return root;
}

async function writeScanLedger(root: string, ledger: ResourcePathLedger) {
  const file = path.join(root, resourcePathLedger);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(ledger));
  return file;
}

test('2000 registered assets share one async ledger read across edited and saved copies without synchronous path probes', async context => {
  const root = await scanFixture(context, 'batch'), project = createProject();
  project.assets = Array.from({ length: 2000 }, (_, index) => ({ id: `clip_${index}`, name: `素材 ${index}`, kind: 'audio', path: `assets/clip-${index}.ogg` }));
  const moved = 'assets/organized/clip-0.ogg';
  await fs.mkdir(path.dirname(path.join(root, moved)), { recursive: true });
  await fs.writeFile(path.join(root, moved), 'known clip');
  await fs.writeFile(path.join(root, project.assets[1].path), 'another known clip');
  const ledger = await writeScanLedger(root, { version: 1, paths: { [project.assets[0].path]: moved } });
  const readFile = context.mock.method(fs, 'readFile');
  const access = context.mock.method(fs, 'access');
  const stat = context.mock.method(fs, 'stat');
  const syncProbes = (['existsSync', 'readFileSync', 'statSync', 'lstatSync', 'realpathSync'] as const).map(method => {
    const observed = context.mock.method(nodeFs, method);
    return () => observed.mock.calls.map(call => call.arguments[0]).filter(file => typeof file === 'string' && file.startsWith(root + path.sep));
  });
  syncBuiltinESMExports();
  try {
    assert.equal(await new AssetDiscovery().scan(root, project, undefined, structuredClone(project)), undefined);
    assert.deepEqual(readFile.mock.calls.map(call => call.arguments[0]), [ledger]);
    assert.deepEqual(access.mock.calls.map(call => call.arguments[0]), [path.join(root, project.assets[0].path)]);
    assert.equal(stat.mock.callCount(), 0);
    assert.deepEqual(syncProbes.flatMap(probe => probe()), []);
    assert.equal(assetSourcePath(root, project.assets[0]), path.join(root, moved));
    assert.ok(syncProbes.some(probe => probe().length > 0));
  } finally {
    context.mock.restoreAll();
    syncBuiltinESMExports();
  }
});

test('discovery follows identity aliases before reused filenames, keeps legacy fallback, and reads each project independently', async context => {
  const parent = await scanFixture(context, 'aliases');
  const first = path.join(parent, 'first'), second = path.join(parent, 'second');
  const project = createProject();
  project.assets = [
    { id: 'first_asset', name: '首项', kind: 'audio', path: 'assets/reused.ogg' },
    { id: 'second_asset', name: '次项', kind: 'audio', path: 'assets/reused.ogg' },
    { id: 'legacy', name: '旧条目', kind: 'audio', path: 'assets/missing.ogg' },
    { id: 'in_place', name: '当前素材', kind: 'audio', path: 'assets/present.ogg' },
  ];
  for (const [root, names] of [[first, ['first', 'second']], [second, ['third', 'fourth']]] as const) {
    await writeScanLedger(root, { version: 1,
      paths: { 'assets/reused.ogg': 'assets/unclaimed.ogg', 'assets/missing.ogg': 'assets/migrated.ogg', 'assets/present.ogg': 'assets/unclaimed.ogg' },
      assets: { first_asset: { 'assets/reused.ogg': `assets/${names[0]}.ogg` }, second_asset: { 'assets/reused.ogg': `assets/${names[1]}.ogg` } },
    });
    await fs.mkdir(path.join(root, 'assets'));
    for (const name of [...names, 'reused', 'present', 'migrated', 'unclaimed']) await fs.writeFile(path.join(root, `assets/${name}.ogg`), name);
  }
  const discovery = new AssetDiscovery();
  for (const root of [first, second]) {
    const scanned = await discovery.scan(root, project);
    assert.deepEqual(scanned?.assets.slice(project.assets.length).map(asset => asset.path).sort(), ['assets/reused.ogg', 'assets/unclaimed.ogg']);
  }
});

test('stored external overrides may differ between snapshots and take precedence over local files or aliases', async context => {
  const root = await scanFixture(context, 'external'), project = createProject();
  const relative = 'assets/proxy.ogg';
  project.assets = [{ id: 'external', name: '外部音频', kind: 'audio', path: relative,
    externalPath: path.join(root, 'assets/fallback.ogg'), externalFiles: { [relative]: path.join(root, 'assets/edited.ogg') },
  }];
  const saved = structuredClone(project);
  saved.assets[0].externalFiles![relative] = path.join(root, 'assets/saved.ogg');
  await writeScanLedger(root, { version: 1, paths: {}, assets: { external: { [relative]: 'assets/alias.ogg' } } });
  await fs.mkdir(path.join(root, 'assets'));
  for (const name of ['proxy', 'fallback', 'edited', 'saved', 'alias']) await fs.writeFile(path.join(root, `assets/${name}.ogg`), name);
  const scanned = await new AssetDiscovery().scan(root, project, undefined, saved);
  assert.deepEqual(scanned?.assets.slice(1).map(asset => asset.path).sort(), ['assets/alias.ogg', 'assets/fallback.ogg', 'assets/proxy.ogg']);
});

test('discovery uses local extension paths without resolving shared originals, while media loading still checks bytes', async context => {
  const parent = await scanFixture(context, 'shared'), project = createProject();
  const root = path.join(parent, 'project'), directory = path.join(parent, 'package');
  const missing = extensionMediaPath('a'.repeat(64), 'missing.ogg'), local = extensionMediaPath('b'.repeat(64), 'local.ogg');
  project.resourceSettings = { directory: 'vns-extension-media', importMode: 'copy' };
  project.assets = [{ id: 'shared', name: '共享音频', kind: 'audio', path: missing }, { id: 'local', name: '项目副本', kind: 'audio', path: local }];
  await fs.mkdir(path.dirname(path.join(root, local)), { recursive: true });
  await fs.writeFile(path.join(root, local), 'local override');
  await fs.mkdir(directory);
  await fs.writeFile(path.join(directory, 'shared.ogg'), 'damaged shared content');
  const lookups: string[] = [];
  context.after(setSharedExtensionMediaResolver(relative => { lookups.push(relative); return [{ directory, relative: 'shared.ogg' }]; }));
  assert.equal(await new AssetDiscovery().scan(root, project), undefined);
  assert.deepEqual(lookups, []);
  assert.equal(assetSourcePath(root, project.assets[1]), path.join(root, local));
  assert.throws(() => assetSourcePath(root, project.assets[0]), /共享扩展素材已被修改或损坏/);
  assert.deepEqual(lookups, [missing]);
});
