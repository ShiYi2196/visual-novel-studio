import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import { hostname } from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { assetFiles, createProject } from '../src/core/model';
import { extensionMediaPath } from '../src/core/extension-package';
import { planExtension, type ExtensionManifest } from '../src/core/extensions';
import { runtimeExtensionManifestFile, runtimeExtensionManifestSchema, runtimeExtensionPlatform, runtimeExtensionPrefix } from '../src/core/runtime-extension-schema';
import { ExtensionLibrary } from '../src/desktop/extension-library';
import { ExtensionLibraryLocation } from '../src/desktop/extension-library-location';
import { assetSourcePath } from '../src/desktop/project-store';
import { runtimeExtensionCacheKey, RuntimeExtensionLibrary } from '../src/desktop/runtime-extension-library';
import { control, expectCandidate, pageProject, sayControls, sayPage, sha256 } from './helpers/extension-packages';

const imageBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/jqkAAAAASUVORK5CYII=', 'base64');
const imagePath = 'assets/界面/frame.png';
const cacheKey = (manifest: ExtensionManifest) => sha256(`${manifest.id}@${manifest.version}`);
const stored = (manifest: ExtensionManifest) => extensionMediaPath(manifest.files[0].sha256, manifest.files[0].path);
const sharedImagePath = (root: string, relative: string) => assetSourcePath(root, { id: 'shared_frame', name: '共享图片', kind: 'image', path: relative });
const exists = async (file: string) => fs.lstat(file).then(() => true).catch(error => { if (error.code === 'ENOENT') return false; throw error; });

async function fixture(context: TestContext, tempRoot = 'artifacts/extension-library-location-2026-11-25/unit-temp') {
  const parent = path.resolve(process.env.VNS_TEST_TEMP_ROOT ?? tempRoot, 'library-location-unit');
  await fs.mkdir(parent, { recursive: true });
  const directory = await fs.mkdtemp(path.join(parent, 'run-'));
  const cache = path.join(directory, 'cache'), bundled = path.join(directory, 'bundled'), settings = path.join(directory, 'extension-library.json');
  const locations: ExtensionLibraryLocation[] = [];
  const createLocation = (settingsFile = settings, defaultRoot = cache) => {
    const location = new ExtensionLibraryLocation(settingsFile, defaultRoot, bundled);
    locations.push(location);
    return location;
  };
  context.after(async () => {
    for (const location of [...locations].reverse()) location.dispose();
    const resolved = await fs.realpath(directory), boundary = await fs.realpath(parent);
    assert.ok(resolved.toLowerCase().startsWith((boundary + path.sep).toLowerCase()));
    assert.match(path.basename(resolved), /^run-/);
    await fs.rm(resolved, { recursive: true, force: true });
  });
  return { directory, cache, bundled, settings, createLocation, location: createLocation(), target: path.join(directory, 'vns-packages') };
}

async function writePackage(directory: string, id = 'studio.location', version = '1.0.0', picture = imageBytes) {
  const project = pageProject([control('frame', 'say', 'image', { assetId: 'frame_image' }), ...sayControls()], item => {
    item.assets = [{ id: 'frame_image', name: '对话边框', kind: 'image', path: imagePath }];
  });
  const projectBytes = Buffer.from(JSON.stringify(project, null, 2) + '\n');
  const manifest: ExtensionManifest = {
    format: 'vns-extension', formatVersion: 2, id, name: '迁移测试扩展', version, author: '测试', license: 'MIT', description: '',
    dependencies: [], bindings: [], provides: [sayPage()], project: sha256(projectBytes), files: [{ path: imagePath, sha256: sha256(picture) }],
  };
  await fs.mkdir(path.join(directory, path.dirname(imagePath)), { recursive: true });
  await fs.writeFile(path.join(directory, imagePath), picture);
  await fs.writeFile(path.join(directory, 'project.vns.json'), projectBytes);
  const manifestPath = path.join(directory, 'extension.vns.json');
  await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
  return { manifestPath, manifest, projectBytes };
}

async function added(context: TestContext, configured = false) {
  const item = await fixture(context);
  const source = await writePackage(path.join(item.directory, 'source'));
  await item.location.library.add(source.manifestPath);
  if (configured) await fs.writeFile(item.settings, JSON.stringify({ formatVersion: 1, directory: item.cache }, null, 2) + '\n');
  await item.location.initialize();
  return { ...item, ...source, cacheDirectory: path.join(item.cache, cacheKey(source.manifest)) };
}

async function assertNoTemporaryFiles(directory: string) {
  assert.deepEqual((await fs.readdir(directory)).filter(name => name.startsWith('.vns-packages-moving-') || name.endsWith('.migration-lock') || name.endsWith('.tmp')), []);
}

async function runtimeLocationFixture(context: TestContext) {
  const item = await fixture(context, 'artifacts/local-generalization-2026-11-26/unit-temp');
  const trustFile = path.join(item.directory, 'profile', 'runtime-extension-trust.json');
  return { ...item, trustFile, runtime: new RuntimeExtensionLibrary(() => item.location.library.root, trustFile) };
}

async function writeRuntimePackage(directory: string, version = '1.0.0') {
  const id = 'studio.runtime-location', label = runtimeExtensionPrefix(id) + 'entry';
  const files = [
    { path: 'main.rpy', bytes: Buffer.from(`init python:\n    raise RuntimeError("migration must not execute code")\n\nlabel ${label}():\n    return {}\n`) },
    { path: 'data/options.json', bytes: Buffer.from(JSON.stringify({ version })) },
    { path: 'data/empty.dat', bytes: Buffer.alloc(0) },
  ];
  for (const file of files) {
    const target = path.join(directory, file.path);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, file.bytes);
  }
  const manifest = runtimeExtensionManifestSchema.parse({
    format: 'vns-runtime-extension', formatVersion: 1, platform: runtimeExtensionPlatform,
    id, name: '迁移测试高级代码', version, author: '测试', license: 'MIT', description: '',
    entries: [{ id: 'entry', name: '入口', label, inputs: [], outputs: [] }],
    files: files.map(file => ({ path: file.path, sha256: sha256(file.bytes) })),
  });
  const manifestPath = path.join(directory, runtimeExtensionManifestFile);
  await fs.writeFile(manifestPath, JSON.stringify(manifest));
  return { manifest, manifestPath, files, key: runtimeExtensionCacheKey(manifest) };
}

test('empty default library previews without writing, moves into a new directory, and reopens there', async context => {
  const { location, cache, target, settings, createLocation, directory } = await fixture(context, 'artifacts/local-generalization-2026-11-26/unit-temp');
  await location.initialize();
  assert.equal(await exists(cache), false);
  assert.equal(await location.library.cachedVersionCount(), 0);
  assert.deepEqual(await location.library.getProblems(), []);
  const preview = await location.preview(target);
  assert.equal(preview.canApply, true, preview.problems.join('\n'));
  assert.deepEqual([preview.versions, preview.files, preview.bytes], [0, 0, 0]);
  assert.equal(await exists(target), false);
  assert.equal(await exists(settings), false);
  assert.deepEqual(await fs.readdir(directory), []);
  const result = await location.apply(preview.token);
  assert.deepEqual(result, { directory: target, previousDirectory: cache, versions: 0, files: 0, bytes: 0 });
  assert.equal(await exists(cache), false);
  assert.deepEqual(await fs.readdir(target), []);
  const restarted = createLocation();
  await restarted.initialize();
  assert.equal(restarted.library.root, target);
  const info = await restarted.info();
  assert.equal(info.versions, 0);
  assert.deepEqual(info.problems, []);
  await assert.rejects(location.apply(preview.token), /预览已失效/);
  await assertNoTemporaryFiles(directory);
});

test('a first migration can create the configuration parent without creating the old empty library', async context => {
  const { directory, target, createLocation } = await fixture(context);
  const profile = path.join(directory, 'new-profile'), settings = path.join(profile, 'settings', 'extension-library.json');
  const cache = path.join(profile, 'extensions'), location = createLocation(settings, cache);
  const preview = await location.preview(target);
  assert.equal(preview.canApply, true, preview.problems.join('\n'));
  assert.equal(await exists(profile), false);
  await location.apply(preview.token);
  assert.equal(await exists(cache), false);
  assert.deepEqual(JSON.parse(await fs.readFile(settings, 'utf8')), { formatVersion: 1, directory: target });
  await assertNoTemporaryFiles(path.dirname(settings));
});

test('all cached versions and raw files move, bundled and unknown files stay behind, and shared references survive restart', async context => {
  const { directory, cache, bundled, target, location, createLocation } = await fixture(context);
  const versions: ExtensionManifest[] = [];
  for (const version of ['1.0.0', '2.0.0']) {
    const source = await writePackage(path.join(directory, `source-${version}`), 'studio.location', version);
    await location.library.add(source.manifestPath);
    versions.push(source.manifest);
  }
  const other = await writePackage(path.join(directory, 'other-source'), 'studio.another');
  await location.library.add(other.manifestPath);
  const builtin = await writePackage(path.join(bundled, 'builtin'), 'studio.bundled', '1.0.0', Buffer.concat([imageBytes, Buffer.from('bundled-only')]));
  const rawManifest = path.join(cache, cacheKey(versions[0]), 'extension.vns.json');
  await fs.writeFile(rawManifest, JSON.stringify(versions[0], null, 4) + '\n\n');
  await fs.writeFile(path.join(cache, 'unrelated.txt'), 'leave me here');
  await fs.writeFile(path.join(cache, cacheKey(versions[0]), 'author-notes.txt'), 'do not copy');
  await location.initialize();
  const before = await location.library.cacheSnapshot();
  const work = createProject('迁移前作品'), manifest = versions[1];
  const candidate = expectCandidate(planExtension(work, { kind: 'install', packageId: manifest.id }, await location.library.source(manifest.id, manifest.version)));
  const projectRoot = path.join(directory, 'work');
  await fs.mkdir(projectRoot);
  const paths = candidate.assets.flatMap(assetFiles);
  await location.library.prepareShared(manifest, new Set(paths));
  const originalProject = JSON.stringify(candidate);
  const relative = stored(manifest);
  assert.ok(sharedImagePath(projectRoot, relative).startsWith(cache + path.sep));
  const preview = await location.preview(target, [projectRoot]);
  assert.equal(preview.canApply, true, preview.problems.join('\n'));
  assert.equal(preview.versions, 3);
  assert.equal(preview.files, 9);
  await location.apply(preview.token);
  const after = await location.library.cacheSnapshot();
  assert.equal(after.contentFingerprint, before.contentFingerprint);
  assert.deepEqual(await fs.readFile(path.join(target, cacheKey(versions[0]), 'extension.vns.json')), await fs.readFile(rawManifest));
  assert.equal(await exists(path.join(target, 'unrelated.txt')), false);
  assert.equal(await exists(path.join(target, cacheKey(versions[0]), 'author-notes.txt')), false);
  assert.equal(await fs.readFile(path.join(cache, 'unrelated.txt'), 'utf8'), 'leave me here');
  assert.equal((await new ExtensionLibrary(cache, bundled).cacheSnapshot()).fingerprint, before.fingerprint);
  assert.equal(await exists(path.join(target, cacheKey(builtin.manifest))), false);
  assert.ok(sharedImagePath(projectRoot, relative).startsWith(target + path.sep));
  assert.equal(JSON.stringify(candidate), originalProject);
  const restarted = createLocation();
  await restarted.initialize();
  assert.ok(sharedImagePath(projectRoot, relative).startsWith(target + path.sep));
  assert.equal((await restarted.library.list()).length, 4);
  await assertNoTemporaryFiles(directory);
});

test('a later preview replaces the earlier token and every applied token is consumed once', async context => {
  const { location, target, directory } = await added(context);
  const first = await location.preview(target), second = await location.preview(path.join(directory, 'second-packages'));
  await assert.rejects(location.apply(first.token), /预览已失效/);
  await location.apply(second.token);
  assert.equal(await exists(target), false);
  await assert.rejects(location.apply(second.token), /预览已失效/);
});

test('a changed project, manifest, media or version set invalidates the migration preview', async context => {
  for (const kind of ['manifest', 'project', 'media', 'added-version', 'deleted-media'] as const) await context.test(kind, async child => {
    const { location, target, settings, cacheDirectory, directory, manifest } = await added(child);
    const preview = await location.preview(target);
    assert.equal(preview.canApply, true, preview.problems.join('\n'));
    if (kind === 'manifest') await fs.appendFile(path.join(cacheDirectory, 'extension.vns.json'), ' ');
    if (kind === 'project') await fs.appendFile(path.join(cacheDirectory, 'project.vns.json'), ' ');
    if (kind === 'media') await fs.appendFile(path.join(cacheDirectory, stored(manifest)), 'modified');
    if (kind === 'deleted-media') await fs.unlink(path.join(cacheDirectory, stored(manifest)));
    if (kind === 'added-version') await location.library.add((await writePackage(path.join(directory, 'next-version'), 'studio.location', '2.0.0')).manifestPath);
    await assert.rejects(location.apply(preview.token));
    await assert.rejects(location.apply(preview.token), /预览已失效/);
    assert.equal(await exists(target), false);
    assert.equal(await exists(settings), false);
    await assertNoTemporaryFiles(directory);
  });
});

test('targets must be new, outside packages and projects, with an existing ordinary parent', async context => {
  const { location, target, directory, cache, bundled } = await added(context);
  const project = path.join(directory, 'work'), markedProject = path.join(directory, 'other-work'), existing = path.join(directory, 'existing');
  await fs.mkdir(project);
  await fs.mkdir(markedProject);
  await fs.writeFile(path.join(markedProject, 'project.vns.json'), '{}');
  await fs.mkdir(existing);
  const cases = [
    { target: existing, pattern: /已存在/ },
    { target: path.join(cache, 'vns-packages'), pattern: /相互包含/ },
    { target: path.join(bundled, 'vns-packages'), pattern: /相互包含/ },
    { target: directory, pattern: /相互包含/ },
    { target: path.join(project, 'vns-packages'), pattern: /相互包含/ },
    { target: path.join(markedProject, 'vns-packages'), pattern: /作品工程内/ },
    { target: path.join(directory, 'missing-parent', 'vns-packages'), pattern: /ENOENT/ },
    { target: 'relative-location', pattern: /绝对路径/ },
  ];
  for (const item of cases) {
    const preview = await location.preview(item.target, [project]);
    assert.equal(preview.canApply, false, item.target);
    assert.match(preview.problems.join('\n'), item.pattern);
  }
  await fs.writeFile(path.join(existing, 'keep.txt'), 'keep');
  assert.equal((await location.preview(existing)).canApply, false);
  assert.equal(await fs.readFile(path.join(existing, 'keep.txt'), 'utf8'), 'keep');
  assert.equal((await location.preview(target, [project])).canApply, true);
  assert.equal(await exists(target), false);
});

test('source and destination ancestors cannot be symlinks or junctions', async context => {
  const { location, directory, cache, settings, bundled } = await added(context);
  const alias = path.join(directory, 'alias');
  try { await fs.symlink(cache, alias, 'junction'); }
  catch (error) {
    if (['EPERM', 'ENOTSUP', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? '')) { context.skip('当前系统不允许创建目录链接'); return; }
    throw error;
  }
  const preview = await location.preview(path.join(alias, 'vns-packages'));
  assert.equal(preview.canApply, false);
  assert.match(preview.problems.join('\n'), /链接/);
  const linkedRoot = new ExtensionLibraryLocation(settings, alias, bundled);
  context.after(() => linkedRoot.dispose());
  await assert.rejects(linkedRoot.initialize(), /链接/);
  await assert.rejects(linkedRoot.assertAvailable(), /链接/);
  const nested = new ExtensionLibraryLocation(settings, path.join(alias, 'missing'), bundled);
  context.after(() => nested.dispose());
  await assert.rejects(nested.assertAvailable(), /链接/);
});

test('invalid and newer settings stay intact and prevent writing through the default library', async context => {
  for (const content of ['{broken', '{"formatVersion":2,"directory":"future"}', '{"formatVersion":1,"directory":"relative"}', '{"formatVersion":1,"directory":"/absolute","unknown":true}']) await context.test(content, async child => {
    const { location, settings, cache, target } = await fixture(child);
    await fs.writeFile(settings, content);
    await assert.rejects(location.initialize());
    await assert.rejects(location.assertAvailable());
    const info = await location.info();
    assert.ok(info.problems.length);
    assert.equal((await location.preview(target)).canApply, false);
    assert.equal(await fs.readFile(settings, 'utf8'), content);
    assert.equal(await exists(cache), false);
    assert.equal(await exists(target), false);
  });
});

test('missing configured library is reported without fallback and becomes readable after restoration', async context => {
  const { location, settings, cache, target, directory } = await fixture(context);
  const custom = path.join(directory, 'external-packages');
  await fs.writeFile(settings, JSON.stringify({ formatVersion: 1, directory: custom }));
  await assert.rejects(location.initialize(), /不会切回默认/);
  assert.equal(location.library.root, custom);
  await assert.rejects(location.assertAvailable(), /不会切回默认/);
  assert.equal((await location.info()).directory, custom);
  assert.equal((await location.preview(target)).canApply, false);
  assert.equal(await exists(cache), false);
  const source = await writePackage(path.join(directory, 'restore-source'));
  await new ExtensionLibrary(custom, path.join(directory, 'empty-bundled')).add(source.manifestPath);
  await location.assertAvailable();
  const project = path.join(directory, 'work');
  await fs.mkdir(project);
  assert.ok(sharedImagePath(project, stored(source.manifest)).startsWith(custom + path.sep));
  assert.equal((await location.preview(target)).canApply, true);
  assert.equal(await exists(cache), false);
});

test('losing a default library that existed during this session blocks recreation', async context => {
  const { location, cache, directory, target } = await added(context);
  const removed = path.join(directory, 'detached-cache');
  await fs.rename(cache, removed);
  await assert.rejects(location.assertAvailable(), /不会切回默认/);
  assert.equal((await location.preview(target)).canApply, false);
  assert.equal(await exists(cache), false);
});

test('broken cached manifests are listed as problems but healthy packages remain accessible', async context => {
  const { location, cache, directory, manifest, target } = await added(context);
  const invalid = path.join(cache, sha256('studio.broken@1.0.0'));
  await fs.mkdir(invalid);
  await fs.writeFile(path.join(invalid, 'extension.vns.json'), '{broken');
  await location.assertAvailable();
  const info = await location.info();
  assert.equal(info.versions, 1);
  assert.ok(info.problems.some(problem => problem.includes('清单')));
  assert.deepEqual((await location.library.source(manifest.id, manifest.version)).manifest, manifest);
  const another = await writePackage(path.join(directory, 'healthy-source'), 'studio.healthy');
  await location.library.add(another.manifestPath);
  const preview = await location.preview(target);
  assert.equal(preview.canApply, false);
  assert.match(preview.problems.join('\n'), /不能迁移/);
  assert.equal(await exists(target), false);
});

test('an external settings change invalidates both a preview and ordinary library access', async context => {
  const { location, target, settings, directory } = await added(context, true);
  const preview = await location.preview(target);
  const external = Buffer.from(JSON.stringify({ formatVersion: 1, directory: path.join(directory, 'another-editor-library') }));
  await fs.writeFile(settings, external);
  await assert.rejects(location.apply(preview.token), /另一个窗口或外部程序/);
  await assert.rejects(location.assertAvailable(), /另一个窗口或外部程序/);
  assert.ok((await location.info()).problems.some(problem => problem.includes('另一个窗口或外部程序')));
  assert.deepEqual(await fs.readFile(settings), external);
  assert.equal(await exists(target), false);
});

test('configuration write failures keep the original settings, library and resolver, then allow a fresh retry', async context => {
  for (const configured of [false, true]) await context.test(configured ? 'replace settings' : 'create settings', async child => {
    const { location, target, settings, directory, cache, manifest } = await added(child, configured);
    const original = configured ? await fs.readFile(settings) : undefined;
    const project = path.join(directory, 'work');
    await fs.mkdir(project);
    const before = sharedImagePath(project, stored(manifest));
    if (configured) {
      const rename = fs.rename.bind(fs);
      child.mock.method(fs, 'rename', async (...args: Parameters<typeof fs.rename>) => {
        if (String(args[1]) === settings) throw Object.assign(new Error('模拟无法写入设置'), { code: 'EACCES' });
        return rename(...args);
      });
    } else {
      const link = fs.link.bind(fs);
      child.mock.method(fs, 'link', async (...args: Parameters<typeof fs.link>) => {
        if (String(args[1]) === settings) throw Object.assign(new Error('模拟无法写入设置'), { code: 'EACCES' });
        return link(...args);
      });
    }
    await assert.rejects(location.apply((await location.preview(target)).token), /模拟无法写入设置/);
    assert.equal(location.library.root, cache);
    assert.equal(sharedImagePath(project, stored(manifest)), before);
    if (original) assert.deepEqual(await fs.readFile(settings), original);
    else assert.equal(await exists(settings), false);
    assert.equal(await exists(target), false);
    await assertNoTemporaryFiles(directory);
    child.mock.restoreAll();
    await location.apply((await location.preview(target)).token);
    assert.equal(location.library.root, target);
    assert.equal(await exists(cache), true);
  });
});

test('a competing directory created after preview is never adopted or removed', async context => {
  const { location, target, settings, directory } = await added(context);
  const preview = await location.preview(target);
  const read = location.library.readCacheSnapshotFile.bind(location.library);
  let injected = false;
  context.mock.method(location.library, 'readCacheSnapshotFile', async (...args: Parameters<typeof read>) => {
    const bytes = await read(...args);
    if (!injected) {
      injected = true;
      await fs.mkdir(target);
      await fs.writeFile(path.join(target, 'someone-elses.txt'), 'belongs to another application');
    }
    return bytes;
  });
  await assert.rejects(location.apply(preview.token), /已存在/);
  assert.equal(await fs.readFile(path.join(target, 'someone-elses.txt'), 'utf8'), 'belongs to another application');
  assert.equal(await exists(settings), false);
  await assertNoTemporaryFiles(directory);
});

test('a source changed while copying aborts before publication and removes only migration products', async context => {
  const { location, target, settings, directory, cacheDirectory } = await added(context);
  const preview = await location.preview(target), sourceManifest = path.join(cacheDirectory, 'extension.vns.json');
  const read = location.library.readCacheSnapshotFile.bind(location.library);
  let injected = false;
  context.mock.method(location.library, 'readCacheSnapshotFile', async (...args: Parameters<typeof read>) => {
    const bytes = await read(...args);
    if (!injected) { injected = true; await fs.appendFile(sourceManifest, ' '); }
    return bytes;
  });
  await assert.rejects(location.apply(preview.token), /已改变/);
  assert.equal(await exists(target), false);
  assert.equal(await exists(settings), false);
  assert.ok((await fs.readFile(sourceManifest, 'utf8')).endsWith(' '));
  await assertNoTemporaryFiles(directory);
});

test('an external settings edit while copying is preserved instead of committing the old preview', async context => {
  const { location, target, settings, directory, cache } = await added(context, true);
  const preview = await location.preview(target);
  const changed = Buffer.from(JSON.stringify({ formatVersion: 2, directory: cache }));
  const read = location.library.readCacheSnapshotFile.bind(location.library);
  let injected = false;
  context.mock.method(location.library, 'readCacheSnapshotFile', async (...args: Parameters<typeof read>) => {
    const bytes = await read(...args);
    if (!injected) { injected = true; await fs.writeFile(settings, changed); }
    return bytes;
  });
  await assert.rejects(location.apply(preview.token), /另一个窗口或外部程序/);
  assert.equal(location.library.root, cache);
  assert.deepEqual(await fs.readFile(settings), changed);
  assert.equal(await exists(target), false);
  await assertNoTemporaryFiles(directory);
});

test('only a validated local lock whose process is gone can be reclaimed', async context => {
  const { location, target, settings, directory } = await added(context);
  const lock = `${settings}.migration-lock`, deadPid = 2147483000;
  await fs.writeFile(lock, JSON.stringify({ formatVersion: 1, host: hostname(), pid: deadPid, token: '11111111-1111-1111-1111-111111111111' }));
  context.mock.method(process, 'kill', (pid: number, signal?: string | number) => {
    assert.equal(pid, deadPid);
    assert.equal(signal, 0);
    throw Object.assign(new Error('process is gone'), { code: 'ESRCH' });
  });
  await location.apply((await location.preview(target)).token);
  assert.equal(location.library.root, target);
  assert.equal(await exists(lock), false);
  await assertNoTemporaryFiles(directory);
});

test('live, inaccessible, foreign and malformed migration locks remain intact', async context => {
  for (const kind of ['alive', 'denied', 'foreign', 'malformed'] as const) await context.test(kind, async child => {
    const { location, target, settings } = await added(child);
    const lock = `${settings}.migration-lock`;
    const bytes = Buffer.from(kind === 'malformed' ? '{broken' : JSON.stringify({ formatVersion: 1, host: kind === 'foreign' ? `${hostname()}-another` : hostname(), pid: 1234567, token: '11111111-1111-1111-1111-111111111111' }));
    await fs.writeFile(lock, bytes);
    child.mock.method(process, 'kill', () => {
      if (kind === 'denied') throw Object.assign(new Error('denied'), { code: 'EPERM' });
      assert.equal(kind, 'alive');
      return true;
    });
    await assert.rejects(location.apply((await location.preview(target)).token), /另一个编辑器|不能确认包库迁移锁/);
    assert.deepEqual(await fs.readFile(lock), bytes);
    assert.equal(await exists(target), false);
    assert.equal(await exists(settings), false);
  });
});

test('a changed lock is preserved even when the old owner process is gone', async context => {
  const { location, target, settings } = await added(context);
  const lock = `${settings}.migration-lock`, initial = JSON.stringify({ formatVersion: 1, host: hostname(), pid: 1234567, token: '11111111-1111-1111-1111-111111111111' });
  const next = initial.replace('1234567', '1234568');
  await fs.writeFile(lock, initial);
  const lstat = fs.lstat.bind(fs);
  let gone = false, replaced = false;
  context.mock.method(process, 'kill', () => { gone = true; throw Object.assign(new Error('gone'), { code: 'ESRCH' }); });
  context.mock.method(fs, 'lstat', async (...args: Parameters<typeof fs.lstat>) => {
    if (gone && !replaced && String(args[0]) === lock) { replaced = true; await fs.writeFile(lock, next); }
    return lstat(...args);
  });
  await assert.rejects(location.apply((await location.preview(target)).token), /迁移锁已被另一个编辑器改变/);
  assert.equal(await fs.readFile(lock, 'utf8'), next);
  assert.equal(await exists(target), false);
});

test('library imports and migrations in different windows use the same exclusive lock', async context => {
  const { location, target, createLocation, directory } = await added(context);
  const other = createLocation();
  await other.initialize();
  const next = await writePackage(path.join(directory, 'next-source'), 'studio.next');
  const preview = await location.preview(target);
  let entered: () => void = () => undefined, release: () => void = () => undefined;
  const inside = new Promise<void>(resolve => { entered = resolve; });
  const barrier = new Promise<void>(resolve => { release = resolve; });
  const write = other.withLibraryWrite(async () => { entered(); await barrier; return other.library.add(next.manifestPath); });
  await inside;
  try {
    await assert.rejects(location.apply(preview.token), /另一个编辑器/);
    await assert.rejects(location.withLibraryWrite(async () => assert.fail('must not enter another writer')), /另一个编辑器/);
    await assert.rejects(other.withLibraryWrite(async () => assert.fail('must not reenter a writer')), /正在修改/);
    assert.equal(await exists(target), false);
  } finally { release(); }
  assert.equal((await write).id, next.manifest.id);
  const fresh = await location.preview(target);
  assert.equal(fresh.versions, 2);
  await location.apply(fresh.token);
  await assert.rejects(other.withLibraryWrite(async () => assert.fail('must refresh changed configuration')), /另一个窗口或外部程序/);
  await assertNoTemporaryFiles(directory);
});

test('a migration lock prevents imports until commit, and failed writes release their own lock', async context => {
  const { location, target, createLocation, directory } = await added(context);
  const other = createLocation();
  await other.initialize();
  const read = location.library.readCacheSnapshotFile.bind(location.library);
  let entered: () => void = () => undefined, release: () => void = () => undefined;
  const inside = new Promise<void>(resolve => { entered = resolve; });
  const barrier = new Promise<void>(resolve => { release = resolve; });
  let waited = false;
  context.mock.method(location.library, 'readCacheSnapshotFile', async (...args: Parameters<typeof read>) => {
    if (!waited) { waited = true; entered(); await barrier; }
    return read(...args);
  });
  const move = location.apply((await location.preview(target)).token);
  await inside;
  try { await assert.rejects(other.withLibraryWrite(async () => assert.fail('must not enter an active migration')), /另一个编辑器/); }
  finally { release(); }
  await move;
  await assert.rejects(location.withLibraryWrite(async () => { throw new Error('writer failed'); }), /writer failed/);
  assert.equal(await location.withLibraryWrite(async () => 'retried'), 'retried');
  await assertNoTemporaryFiles(directory);
});

test('ordinary and all exact runtime versions migrate together, preserving raw files and keeping trust in the profile', async context => {
  const { location, runtime, trustFile, directory, cache, target, bundled, createLocation } = await runtimeLocationFixture(context);
  const ordinary = await writePackage(path.join(directory, 'ordinary-source'));
  await location.withLibraryWrite(() => location.library.add(ordinary.manifestPath));
  const versions = [];
  for (const version of ['1.0.0', '2.0.0']) {
    const source = await writeRuntimePackage(path.join(directory, `runtime-source-${version}`), version);
    await location.withLibraryWrite(() => runtime.add(source.manifestPath));
    versions.push(source);
  }
  await runtime.setTrust(versions[0].manifest, true);
  const trust = await fs.readFile(trustFile);
  const captured = versions[0], rawManifest = Buffer.from(JSON.stringify(captured.manifest, null, 4) + '\n\n');
  await fs.writeFile(path.join(runtime.root, captured.key, runtimeExtensionManifestFile), rawManifest);
  await fs.writeFile(path.join(runtime.root, captured.key, 'unlisted.rpy'), 'not listed');
  await fs.writeFile(path.join(runtime.root, path.basename(trustFile)), trust);
  const before = await location.library.cacheSnapshot();
  const info = await location.info();
  assert.equal(info.versions, 3);
  assert.deepEqual(info.problems, []);
  const preview = await location.preview(target);
  assert.equal(preview.canApply, true, preview.problems.join('\n'));
  assert.deepEqual([preview.versions, preview.files, preview.bytes], [3, 11, before.bytes]);
  const result = await location.apply(preview.token);
  assert.deepEqual(result, { directory: target, previousDirectory: cache, versions: 3, files: 11, bytes: before.bytes });
  assert.equal((await location.library.cacheSnapshot()).contentFingerprint, before.contentFingerprint);
  assert.equal((await new ExtensionLibrary(cache, bundled).cacheSnapshot()).fingerprint, before.fingerprint);
  assert.deepEqual(await fs.readFile(path.join(runtime.root, captured.key, runtimeExtensionManifestFile)), rawManifest);
  assert.equal(await exists(path.join(runtime.root, captured.key, 'unlisted.rpy')), false);
  assert.equal(await exists(path.join(runtime.root, path.basename(trustFile))), false);
  assert.equal(await fs.readFile(path.join(cache, 'runtime', captured.key, 'unlisted.rpy'), 'utf8'), 'not listed');
  assert.deepEqual(await fs.readFile(path.join(cache, 'runtime', path.basename(trustFile))), trust);
  assert.deepEqual(await fs.readFile(trustFile), trust);
  const restarted = createLocation();
  await restarted.initialize();
  const sameProfile = new RuntimeExtensionLibrary(() => restarted.library.root, trustFile);
  const freshProfile = new RuntimeExtensionLibrary(() => restarted.library.root, path.join(directory, 'fresh-profile', path.basename(trustFile)));
  assert.deepEqual((await sameProfile.list()).map(item => [item.manifest.version, item.trusted]), [['2.0.0', false], ['1.0.0', true]]);
  assert.ok((await freshProfile.list()).every(item => !item.trusted));
  for (const source of versions) {
    const snapshot = await sameProfile.snapshot(source.manifest);
    assert.deepEqual(snapshot.files, source.files);
    assert.equal(snapshot.directory, path.join(target, 'runtime', source.key));
  }
  await assertNoTemporaryFiles(directory);
});

test('changing runtime bytes, identities, or the exact version set invalidates a preview without moving the library', async context => {
  for (const kind of ['raw-manifest', 'listed-file', 'missing-file', 'replaced-file', 'mismatched-key', 'added-version'] as const) await context.test(kind, async child => {
    const { location, runtime, target, settings, cache, directory } = await runtimeLocationFixture(child);
    const source = await writeRuntimePackage(path.join(directory, 'source'));
    await location.withLibraryWrite(() => runtime.add(source.manifestPath));
    const preview = await location.preview(target);
    assert.equal(preview.canApply, true, preview.problems.join('\n'));
    const packageDirectory = path.join(runtime.root, source.key), listed = path.join(packageDirectory, 'data/options.json');
    let pattern = /共享包内容已改变/;
    if (kind === 'raw-manifest') await fs.appendFile(path.join(packageDirectory, runtimeExtensionManifestFile), '\n');
    if (kind === 'listed-file') { await fs.appendFile(listed, ' '); pattern = /高级代码文件已改变/; }
    if (kind === 'missing-file') { await fs.unlink(listed); pattern = /高级代码扩展.*不能迁移/; }
    if (kind === 'replaced-file') {
      const original = await fs.readFile(listed);
      await fs.rename(listed, `${listed}.old`);
      await fs.writeFile(listed, original);
    }
    if (kind === 'mismatched-key') {
      await fs.rename(packageDirectory, path.join(runtime.root, '0'.repeat(64)));
      pattern = /缓存身份不匹配/;
      const info = await location.info();
      assert.equal(info.versions, 0);
      assert.match(info.problems.join('\n'), pattern);
    }
    if (kind === 'added-version') {
      const next = await writeRuntimePackage(path.join(directory, 'next-version'), '2.0.0');
      await location.withLibraryWrite(() => runtime.add(next.manifestPath));
    }
    await assert.rejects(location.apply(preview.token), pattern);
    await assert.rejects(location.apply(preview.token), /迁移预览已失效/);
    if (kind === 'mismatched-key') {
      const fresh = await location.preview(target);
      assert.equal(fresh.canApply, false);
      assert.match(fresh.problems.join('\n'), pattern);
    }
    assert.equal(location.library.root, cache);
    assert.equal(await exists(target), false);
    assert.equal(await exists(settings), false);
    assert.equal(await exists(cache), true);
    await assertNoTemporaryFiles(directory);
  });
});

test('a runtime source changed during copying prevents activation and leaves the original library in place', async context => {
  const { location, runtime, directory, target, cache, settings } = await runtimeLocationFixture(context);
  const source = await writeRuntimePackage(path.join(directory, 'old-source'));
  await location.withLibraryWrite(() => runtime.add(source.manifestPath));
  const manifest = path.join(runtime.root, source.key, runtimeExtensionManifestFile);
  const preview = await location.preview(target);
  assert.equal(preview.canApply, true, preview.problems.join('\n'));
  const read = location.library.readCacheSnapshotFile.bind(location.library);
  let injected = false;
  context.mock.method(location.library, 'readCacheSnapshotFile', async (...args: Parameters<typeof read>) => {
    const bytes = await read(...args);
    if (!injected && args[0].relative === path.join('runtime', source.key, runtimeExtensionManifestFile)) {
      injected = true;
      await fs.appendFile(manifest, ' ');
    }
    return bytes;
  });
  await assert.rejects(location.apply(preview.token), /共享包内容已改变/);
  assert.equal(injected, true);
  assert.equal(location.library.root, cache);
  assert.equal(await exists(target), false);
  assert.equal(await exists(settings), false);
  assert.ok((await fs.readFile(manifest, 'utf8')).endsWith(' '));
  await assertNoTemporaryFiles(directory);
});

test('a concurrent runtime import holds the existing migration lock and is included in the next preview', async context => {
  const { location, runtime, directory, target, trustFile, createLocation } = await runtimeLocationFixture(context);
  const original = await writeRuntimePackage(path.join(directory, 'source'));
  await location.withLibraryWrite(() => runtime.add(original.manifestPath));
  const other = createLocation(), otherRuntime = new RuntimeExtensionLibrary(() => other.library.root, trustFile);
  await other.initialize();
  const next = await writeRuntimePackage(path.join(directory, 'new-version'), '2.0.0');
  const preview = await location.preview(target);
  assert.equal(preview.versions, 1);
  let entered: () => void = () => undefined, release: () => void = () => undefined;
  const inside = new Promise<void>(resolve => { entered = resolve; });
  const barrier = new Promise<void>(resolve => { release = resolve; });
  const writing = other.withLibraryWrite(async () => { entered(); await barrier; return otherRuntime.add(next.manifestPath); });
  await inside;
  try { await assert.rejects(location.apply(preview.token), /另一个编辑器/); }
  finally { release(); }
  assert.equal((await writing).manifest.version, '2.0.0');
  assert.equal(await exists(target), false);
  const fresh = await location.preview(target);
  assert.equal(fresh.versions, 2);
  await location.apply(fresh.token);
  assert.equal((await runtime.list()).length, 2);
  await assertNoTemporaryFiles(directory);
});
