import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { captureBlueprintFragment, pasteBlueprintFragment } from '../src/core/blueprint-clipboard';
import { assertBlueprintFragmentIntact } from '../src/core/blueprint-clipboard-integrity';
import { blueprintFragmentWarnings } from '../src/core/blueprint-clipboard-references';
import { blueprintTaskProblems } from '../src/core/blueprint-tasks';
import { validateBlueprints } from '../src/core/blueprint-validation';
import { exportSettings } from '../src/core/export-settings';
import { packageContents } from '../src/core/extension-package';
import { createProject, projectSchema, type Project } from '../src/core/model';
import { previewActionContext, previewActionRunner } from '../src/core/preview-actions';
import { createUiPrefab, instantiateUiPrefab, uiPrefabProblems } from '../src/core/ui-prefab';
import { installRuntimeExtension, nativeBlueprintProblem, removeRuntimeExtension } from '../src/core/runtime-extensions';
import { canonicalRuntimeManifest, runtimeExtensionCodeDirectory, runtimeExtensionManifestFile, runtimeExtensionManifestSchema, runtimeExtensionPathProblem, runtimeExtensionPrefix, runtimeExtensionStorageDirectory, type RuntimeExtensionManifest } from '../src/core/runtime-extension-schema';
import { configureRuntimeExtensionLibrary, createRuntimeExtensionSource, publishRuntimeExtensionSource, readRuntimeExtensionFolder, runtimeExtensionCacheKey, runtimeExtensionFingerprint, RuntimeExtensionLibrary } from '../src/desktop/runtime-extension-library';
import { loadProject, saveProject } from '../src/desktop/project-store';
import { compileProject } from '../src/runtime/compiler';
import { checkExportEnvironment } from '../src/runtime/game-export';
import { buildProject } from '../src/runtime/service';
import { packageSource } from './helpers/extension-packages';

const digest = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const body = 'label vnsx_verification_native_calculate(value=3):\n    return {"result": value * 2}\n';
function manifest(version = '1.0.0'): RuntimeExtensionManifest {
  return runtimeExtensionManifestSchema.parse({ format: 'vns-runtime-extension', formatVersion: 1, platform: 'windows-renpy-8.5', id: 'verification.native', name: '高级代码测试', author: '隔离测试作者', license: '测试许可', description: '', version,
    entries: [{ id: 'calculate', name: '翻倍', label: 'vnsx_verification_native_calculate', inputs: [{ id: 'value', name: '输入', type: 'number', defaultValue: 3 }], outputs: [{ id: 'result', name: '结果', type: 'number', defaultValue: 0 }] }],
    files: [{ path: 'main.rpy', sha256: digest(body) }] });
}
function installed() {
  const project = createProject('高级代码测试'); installRuntimeExtension(project, manifest());
  return { project, graph: project.blueprints[0] };
}
function caller(project: Project, nativeId: string) {
  const graph = createBlueprintGraph('function', '调用原生入口');
  const call = blueprintNodeDefaults('callFunction'); call.properties = { graphId: nativeId, arg_value: 5 };
  graph.nodes.push(call); project.blueprints.push(graph); synchronizeBlueprintSignatures(project);
  assert.equal(connectBlueprintPins(graph, graph.nodes[0].id, 'exec', call.id, 'exec_in'), undefined);
  return { graph, call };
}
async function fixture(context: TestContext) {
  const parent = path.resolve(process.env.VNS_TEST_TEMP_ROOT ? path.join(process.env.VNS_TEST_TEMP_ROOT, 'runtime-extensions') : 'artifacts/local-generalization-2026-11-26/unit-temp/runtime-extensions');
  await fs.mkdir(parent, { recursive: true });
  assert.equal((await fs.realpath(parent)).toLowerCase(), parent.toLowerCase());
  const directory = await fs.mkdtemp(path.join(parent, 'run-')), identity = await fs.lstat(directory);
  context.after(async () => {
    assert.equal(path.dirname(directory).toLowerCase(), parent.toLowerCase());
    assert.equal((await fs.realpath(directory)).toLowerCase(), directory.toLowerCase());
    const current = await fs.lstat(directory); assert.ok(current.isDirectory() && !current.isSymbolicLink());
    assert.equal(current.ino, identity.ino); assert.equal(current.dev, identity.dev);
    await fs.rm(directory, { recursive: true, force: false });
  });
  const source = path.join(directory, 'source'), cache = path.join(directory, 'cache'), trustFile = path.join(directory, 'profile/trust.json');
  await fs.mkdir(source);
  const library = new RuntimeExtensionLibrary(() => cache, trustFile);
  return { directory, source, cache, trustFile, library };
}
async function writePackage(directory: string, metadata = manifest(), files: Record<string, string | Buffer> = { 'main.rpy': body }) {
  for (const [relative, bytes] of Object.entries(files)) {
    const target = path.join(directory, relative); await fs.mkdir(path.dirname(target), { recursive: true }); await fs.writeFile(target, bytes);
  }
  await fs.mkdir(directory, { recursive: true });
  const file = path.join(directory, runtimeExtensionManifestFile); await fs.writeFile(file, JSON.stringify(metadata)); return file;
}

test('runtime manifests enforce paths, compatible scalar pins, unique labels and namespace prefixes', () => {
  const source = manifest();
  for (const relative of ['../main.rpy', '/main.rpy', 'C:/main.rpy', 'link\\main.rpy', 'aux.py', 'folder./main.rpy', 'main.exe', 'main.RPY', 'main.rpy:stream', 'folder//main.rpy']) assert.ok(runtimeExtensionPathProblem(relative), relative);
  for (const relative of ['main.rpy', 'python-packages/module.py', 'python-packages/module.pyd', 'data/characters.json']) assert.equal(runtimeExtensionPathProblem(relative), undefined, relative);
  const invalids = [
    { ...source, platform: 'android' }, { ...source, scripts: ['run.exe'] }, { ...source, trusted: true },
    { ...source, entries: [source.entries[0], source.entries[0]] },
    { ...source, files: [...source.files, { path: 'MAIN.rpy', sha256: '0'.repeat(64) }] },
    { ...source, entries: [{ ...source.entries[0], label: 'start' }] },
    { ...source, entries: [{ ...source.entries[0], inputs: [{ id: 'value', name: '输入', type: 'number', defaultValue: '3' }] }] },
    { ...source, entries: [{ ...source.entries[0], inputs: [{ id: 'class', name: '输入', type: 'number', defaultValue: 3 }] }] },
  ];
  for (const value of invalids) assert.equal(runtimeExtensionManifestSchema.safeParse(value).success, false);
  assert.equal(canonicalRuntimeManifest(source), canonicalRuntimeManifest({ ...source, files: [{ sha256: source.files[0].sha256, path: 'main.rpy' }] }));
});

test('native wrappers survive serialization and upgrades preserve callers without preserving stale signatures', () => {
  const { project, graph } = installed();
  assert.equal(project.schemaVersion, 12); assert.equal(graph.exposedInputs[0].required, false);
  const loaded = projectSchema.parse(JSON.parse(JSON.stringify(project)));
  assert.equal(nativeBlueprintProblem(loaded, loaded.blueprints[0]), undefined);
  assert.deepEqual(validateBlueprints(loaded).filter(item => item.severity === 'error'), []);
  caller(project, graph.id);
  const next = manifest('1.0.1'); next.name = '新版'; next.entries[0].inputs[0].name = '新名称'; next.entries[0].inputs[0].defaultValue = 7;
  installRuntimeExtension(project, next);
  assert.equal(project.blueprints.find(item => item.native)?.id, graph.id);
  assert.equal(project.blueprints.find(item => item.native)?.exposedInputs[0].defaultValue, 7);
  assert.equal(nativeBlueprintProblem(project, project.blueprints.find(item => item.native)!), undefined);
  const incompatible = manifest('2.0.0'); incompatible.entries[0].inputs[0].type = 'string'; incompatible.entries[0].inputs[0].defaultValue = '';
  const before = structuredClone(project);
  assert.throws(() => installRuntimeExtension(project, incompatible), /仍被.*使用/); assert.deepEqual(project, before);
  assert.throws(() => removeRuntimeExtension(project, next.id), /仍被.*使用/); assert.deepEqual(project, before);
  const edited = structuredClone(next); edited.author = '另一作者';
  assert.throws(() => installRuntimeExtension(project, edited), /提高版本号/);
});

test('native removal includes references retained in prefab definitions and rejects namespace collisions', () => {
  const { project, graph } = installed();
  project.ui.prefabs = [{ version: 1, id: 'native_prefab', name: '原生调用按钮', revision: 1, rootId: 'native_button', components: [{ id: 'native_button', kind: 'button', page: 'say', text: '调用', x: 0, y: 0, width: .2, height: .1, action: 'blueprint', blueprintId: graph.id }], graphs: [], animations: [], bindings: [], exposed: [] }];
  assert.throws(() => removeRuntimeExtension(project, manifest().id), /预制体/);
  const conflicting = manifest(); conflicting.id = 'verification-native'; conflicting.entries[0].id = 'another'; conflicting.entries[0].label = runtimeExtensionPrefix(conflicting.id) + 'another';
  assert.throws(() => installRuntimeExtension(project, conflicting), /前缀/);
  delete project.ui.prefabs; removeRuntimeExtension(project, manifest().id);
  assert.equal(project.runtimeExtensions?.length, 0); assert.equal(project.blueprints.length, 0);
});

test('native calls stop editor preview instead of continuing with fabricated output and are rejected in tasks', () => {
  const { project, graph } = installed(), invocation = caller(project, graph.id);
  project.variables.push({ id: 'after_native', name: '调用后', type: 'number', initial: 0, persistent: false });
  const after = blueprintNodeDefaults('setVariable'); after.properties = { scope: 'project', variableId: 'after_native', value: 9 }; invocation.graph.nodes.push(after);
  assert.equal(connectBlueprintPins(invocation.graph, invocation.call.id, 'exec_out', after.id, 'exec_in'), undefined);
  const context = previewActionContext(project), runner = previewActionRunner(project, [{ kind: 'blueprint', blueprintId: invocation.graph.id }], context);
  for (let step = runner.iterator.next(); !step.done; step = runner.iterator.next()) {}
  assert.equal(context.incomplete, true); assert.equal(context.variables.after_native, 0);
  assert.match(blueprintTaskProblems(project, graph.id).map(item => item.message).join(' '), /高级代码/);
  assert.match(blueprintTaskProblems(project, invocation.graph.id).map(item => item.message).join(' '), /高级代码/);
  const fragment = captureBlueprintFragment(project, invocation.graph, [after.id]);
  assert.throws(() => pasteBlueprintFragment(graph, fragment, { x: 0, y: 0 }), /高级代码入口不能/);
});

test('shared native calls remain explicit dependencies of prefab instances after package updates', () => {
  const { project, graph } = installed();
  project.ui.components = [{ id: 'native_prefab_button', name: '调用本地代码', kind: 'button', page: 'say', text: '调用', x: 0, y: 0, width: .2, height: .1, action: 'blueprint', blueprintId: graph.id }];
  const prefab = createUiPrefab(project, 'ui:say', ['native_prefab_button'], '代码按钮');
  assert.equal(prefab.graphs.some(item => item.native), false);
  assert.equal(prefab.components[0].blueprintId, graph.id);
  const rootId = instantiateUiPrefab(project, prefab.id, 'ui:say', {});
  assert.equal(project.ui.components.find(item => item.id === rootId)?.blueprintId, graph.id);
  const updated = manifest('1.0.1'); updated.entries[0].inputs[0].name = '新版输入'; updated.entries[0].inputs[0].defaultValue = 8;
  installRuntimeExtension(project, updated);
  assert.equal(project.blueprints.find(item => item.native)?.id, graph.id);
  assert.deepEqual(uiPrefabProblems(project, prefab), []);
  assert.deepEqual(uiPrefabProblems(project, project.ui.prefabInstances![0].baseline), []);
  assert.throws(() => removeRuntimeExtension(project, updated.id), /仍被/);
});

test('shared blueprint text warns about missing native callers and rejects incompatible target signatures', () => {
  const { project, graph } = installed(), invocation = caller(project, graph.id);
  const fragment = captureBlueprintFragment(project, invocation.graph, [invocation.call.id]);
  const target = createProject('另一个作品'), destination = createBlueprintGraph('function', '接收'); target.blueprints = [destination];
  assert.match(blueprintFragmentWarnings(target, destination, fragment).join(' '), /不存在.*重新指定/);
  installRuntimeExtension(target, manifest());
  const targetNative = target.blueprints.find(item => item.native)!;
  targetNative.id = graph.id; targetNative.exposedInputs[0].dataType = 'string'; targetNative.exposedInputs[0].defaultValue = '';
  const before = structuredClone(destination), inserted = pasteBlueprintFragment(destination, fragment, { x: 0, y: 0 });
  synchronizeBlueprintSignatures(target);
  assert.throws(() => assertBlueprintFragmentIntact(before, destination, fragment, inserted), /类型不同|接口|改写/);
});

test('closed page notifications cannot reenter native interaction', () => {
  const { project, graph } = installed(), events = createBlueprintGraph('ui', '页面关闭完成'); events.uiPageId = 'ui:say';
  const event = blueprintNodeDefaults('eventPage'), call = blueprintNodeDefaults('callFunction');
  event.properties = { phase: 'closed', pageId: 'ui:say' }; call.properties.graphId = graph.id;
  events.nodes = [event, call]; project.blueprints.push(events); synchronizeBlueprintSignatures(project);
  assert.equal(connectBlueprintPins(events, event.id, 'exec', call.id, 'exec_in'), undefined);
  assert.match(validateBlueprints(project).map(item => item.message).join(' '), /关闭通知不能调用高级代码/);
});

test('native wrappers and callers cannot silently travel inside a normal UI package', () => {
  const { project, graph } = installed(), invocation = caller(project, graph.id);
  for (const offered of [graph, invocation.graph]) {
    const source = packageSource('verification.ordinary', '1.0.0', project, [{ kind: 'blueprint', id: offered.id, name: offered.name }]);
    for (const authoring of [true, false]) assert.match(packageContents(source, authoring).problems.join(' '), /高级代码/);
  }
  const compiled = compileProject(project, { development: true });
  assert.deepEqual(compiled.diagnostics.filter(item => item.severity === 'error'), []);
  assert.match(Object.values(compiled.files).join('\n'), /call expression "vnsx_verification_native_calculate" pass \(\*\*vn_native_values/);
  assert.match(compiled.files['game/00-vn-native-extensions.rpy'], /def vn_native_package_path/);
  assert.match(Object.values(compiled.files).join('\n'), /build\.classify\("game\/vns-runtime-code\/\*\*", "windows"\)/);
});

test('source import verifies bytes without executing code, and exact versions remain immutable', async context => {
  const { directory, source, library } = await fixture(context), marker = path.join(directory, 'executed.txt');
  const text = `init python:\n    open(${JSON.stringify(marker.replaceAll('\\', '/'))}, "w").write("executed")\n` + body;
  const metadata = manifest(); metadata.files[0].sha256 = digest(text);
  const file = await writePackage(source, metadata, { 'main.rpy': text });
  const added = await library.add(file); assert.equal(added.trusted, false); assert.equal(added.fingerprint, runtimeExtensionFingerprint(metadata));
  assert.equal(await fs.stat(marker).catch(() => undefined), undefined);
  const project = createProject(); installRuntimeExtension(project, metadata);
  await assert.rejects(library.prepare(project), /尚未.*信任/);
  await fs.writeFile(path.join(source, 'main.rpy'), text + '\n');
  await assert.rejects(library.add(file), /文件已改变/);
  metadata.files[0].sha256 = digest(text + '\n'); await fs.writeFile(file, JSON.stringify(metadata));
  await assert.rejects(library.add(file), /同一高级代码版本已有不同内容/);
  assert.equal((await library.snapshot(added.manifest)).fingerprint, added.fingerprint);
  assert.equal(await fs.stat(marker).catch(() => undefined), undefined);
});

test('trust follows full package content, survives restart only locally and can be revoked after corruption', async context => {
  const { source, library, cache, trustFile } = await fixture(context), file = await writePackage(source), added = await library.add(file);
  await library.setTrust(added.manifest, true); assert.equal(await library.trusted(added.manifest), true);
  const restarted = new RuntimeExtensionLibrary(() => cache, trustFile); assert.equal(await restarted.trusted(added.manifest), true);
  const newer = { ...added.manifest, version: '1.0.1' }; assert.equal(await restarted.trusted(newer), false);
  assert.equal(await restarted.trusted({ ...added.manifest, author: '新作者' }), false);
  await fs.writeFile(path.join(added.directory, 'main.rpy'), 'changed');
  const infos = await library.list({ runtimeExtensions: [added.manifest] });
  assert.equal(infos.length, 1); assert.match(infos[0].problem!, /文件已改变/); assert.equal(infos[0].trusted, true);
  await assert.rejects(library.prepare({ runtimeExtensions: [added.manifest] }), /文件已改变/);
  assert.equal((await library.setTrust(added.manifest, false)).trusted, false);
  assert.equal(await library.trusted(added.manifest), false);
  await assert.rejects(library.setTrust(added.manifest, true), /文件已改变/);
});

test('source publishing refreshes hashes into a new version without overwriting source or existing packages', async context => {
  const { directory, library } = await fixture(context), source = await createRuntimeExtensionSource(directory);
  const original = await fs.readFile(path.join(source, runtimeExtensionManifestFile), 'utf8');
  await fs.appendFile(path.join(source, 'main.rpy'), '\n');
  const published = await publishRuntimeExtensionSource(source, directory), snapshot = await readRuntimeExtensionFolder(published);
  assert.equal(await fs.readFile(path.join(source, runtimeExtensionManifestFile), 'utf8'), original);
  assert.notEqual(snapshot.manifest.files[0].sha256, JSON.parse(original).files[0].sha256);
  await library.add(path.join(published, runtimeExtensionManifestFile));
  await assert.rejects(publishRuntimeExtensionSource(source, directory), /不会覆盖/);
  assert.equal((await fs.readdir(directory)).some(name => name.startsWith('.runtime-package-')), false);
});

test('a broken uninstalled cache cannot hide healthy packages or an installed revocation entry', async context => {
  const { directory, source, library } = await fixture(context);
  const first = await library.add(await writePackage(source));
  const secondSource = path.join(directory, 'source-two'), secondManifest = manifest('1.0.1');
  const second = await library.add(await writePackage(secondSource, secondManifest));
  await library.setTrust(first.manifest, true);
  await fs.writeFile(path.join(second.directory, 'main.rpy'), 'broken');
  let listed = await library.list({ runtimeExtensions: [first.manifest] });
  assert.equal(listed.find(item => item.fingerprint === first.fingerprint)?.trusted, true);
  assert.match(listed.find(item => item.fingerprint === second.fingerprint)?.problem ?? '', /文件已改变/);
  await fs.writeFile(path.join(second.directory, runtimeExtensionManifestFile), '{broken');
  listed = await library.list({ runtimeExtensions: [first.manifest] });
  assert.equal(listed.find(item => item.fingerprint === first.fingerprint)?.trusted, true);
  assert.equal((await library.setTrust(first.manifest, false)).trusted, false);
});

test('save as carries exact native package files but no trust to another machine', async context => {
  const { directory, source, library } = await fixture(context), file = await writePackage(source), added = await library.add(file);
  const release = configureRuntimeExtensionLibrary(library); context.after(release);
  const { project } = installed(), original = path.join(directory, 'original'), copied = path.join(directory, 'copied');
  await saveProject(path.join(original, 'project.vns.json'), project);
  await library.setTrust(added.manifest, true);
  await saveProject(path.join(copied, 'project.vns.json'), project, original);
  const local = path.join(copied, runtimeExtensionStorageDirectory, added.fingerprint);
  assert.equal((await readRuntimeExtensionFolder(local)).fingerprint, added.fingerprint);
  const loaded = (await loadProject(path.join(copied, 'project.vns.json'))).project;
  const newMachine = new RuntimeExtensionLibrary(() => path.join(directory, 'different-cache'), path.join(directory, 'different-profile/trust.json'));
  assert.equal((await newMachine.list(loaded, copied))[0].trusted, false);
  await assert.rejects(newMachine.prepare(loaded, copied), /尚未.*信任/);
  await newMachine.setTrust(added.manifest, true, copied);
  assert.equal((await newMachine.prepare(loaded, copied))[0].directory, local);
  const savedText = await fs.readFile(path.join(copied, 'project.vns.json'), 'utf8'); assert.equal(savedText.includes('trusted'), false);
});

test('untrusted and Android builds fail before execution and remove previously generated native code', async context => {
  const { directory, source, library } = await fixture(context), metadata = manifest(); await library.add(await writePackage(source, metadata));
  const release = configureRuntimeExtensionLibrary(library); context.after(release);
  const { project } = installed(), game = path.join(directory, 'build/game'), native = path.join(game, runtimeExtensionCodeDirectory, runtimeExtensionFingerprint(metadata));
  await fs.mkdir(native, { recursive: true }); await fs.writeFile(path.join(native, 'main.rpyc'), 'old');
  for (const file of ['00-vn-native-extensions.rpy', '00-vn-native-extensions.rpyc', 'unrelated.txt']) await fs.writeFile(path.join(game, file), 'old');
  const result = await buildProject({ project, outputDir: path.dirname(game), sdkRoot: path.join(directory, 'must-not-start') });
  assert.equal(result.ok, false); assert.match(result.diagnostics.map(item => item.message).join(' '), /尚未.*信任/);
  await assert.rejects(fs.stat(native), { code: 'ENOENT' });
  for (const file of ['00-vn-native-extensions.rpy', '00-vn-native-extensions.rpyc']) await assert.rejects(fs.stat(path.join(game, file)), { code: 'ENOENT' });
  assert.equal(await fs.readFile(path.join(game, 'unrelated.txt'), 'utf8'), 'old');
  await library.setTrust(metadata, true); project.exportSettings = { ...exportSettings(project), platform: 'android' };
  const android = await buildProject({ project, development: false, outputDir: path.dirname(game), sdkRoot: path.join(directory, 'must-not-start') });
  assert.equal(android.ok, false); assert.match(android.diagnostics.map(item => item.message).join(' '), /Windows.*Android/);
  const check = await checkExportEnvironment(project, { sdkRoot: null, spineRuntimeDir: path.join(directory, 'spine') }, async () => undefined);
  assert.equal(check.checks.find(item => item.id === 'runtimeExtensions')?.status, 'missing');
});

test('UTF-8 and x64 binary validation happens before cache publication', async context => {
  const { source, library, cache } = await fixture(context), metadata = manifest();
  const invalid = Buffer.from([0xff, 0xfe, 0x00, 0x61]); metadata.files[0].sha256 = digest(invalid);
  const file = await writePackage(source, metadata, { 'main.rpy': invalid }); await assert.rejects(library.add(file), /UTF-8/);
  const invalidDll = Buffer.from('not a PE library'), withDll = manifest(); withDll.files.push({ path: 'python-packages/native.dll', sha256: digest(invalidDll) });
  await writePackage(source, withDll, { 'main.rpy': body, 'python-packages/native.dll': invalidDll }); await assert.rejects(library.add(file), /Windows 库格式/);
  await assert.rejects(fs.stat(path.join(cache, 'runtime', runtimeExtensionCacheKey(withDll))), { code: 'ENOENT' });
});
