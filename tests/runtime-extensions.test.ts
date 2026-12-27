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
import { packageContents } from '../src/core/extension-package';
import { createProject, projectSchema, type Project } from '../src/core/model';
import { previewActionContext, previewActionRunner } from '../src/core/preview-actions';
import { createUiPrefab, instantiateUiPrefab, uiPrefabProblems } from '../src/core/ui-prefab';
import { installRuntimeExtension, nativeBlueprintProblem, removeRuntimeExtension } from '../src/core/runtime-extensions';
import { canonicalRuntimeManifest, runtimeExtensionManifestFile, runtimeExtensionManifestSchema, runtimeExtensionPathProblem, runtimeExtensionPrefix, runtimeExtensionStorageDirectory, type RuntimeExtensionManifest } from '../src/core/runtime-extension-schema';
import { configureRuntimeExtensionLibrary, readRuntimeExtensionFolder, runtimeExtensionCacheKey, runtimeExtensionFingerprint, RuntimeExtensionLibrary } from '../src/desktop/runtime-extension-library';
import { loadProject, saveProject } from '../src/desktop/project-store';
import { compileGodotStory } from '../src/runtime/godot-story';
import { objectControls, packageSource } from './helpers/extension-packages';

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
  const library = new RuntimeExtensionLibrary(() => path.join(directory, 'cache'));
  return { directory, library };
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
  project.ui.components = objectControls({ id: 'native_prefab_button', name: '调用本地代码', kind: 'button', page: 'say', text: '调用', x: 0, y: 0, width: .2, height: .1, action: 'blueprint', blueprintId: graph.id });
  const prefab = createUiPrefab(project, 'ui:say', ['owner_native_prefab_button'], '代码按钮');
  assert.equal(prefab.graphs.some(item => item.native), false);
  assert.equal(prefab.components.find(item => item.kind === 'button' && item.objectId === prefab.rootId)?.blueprintId, graph.id);
  const rootId = instantiateUiPrefab(project, prefab.id, 'ui:say', {});
  assert.equal(project.ui.components.find(item => item.kind === 'button' && item.objectId === rootId)?.blueprintId, graph.id);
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
  const before = structuredClone(project);
  const compiled = compileGodotStory(project, {}, 'retired-extension');
  assert.ok(compiled.diagnostics.some(issue => issue.nodeId === invocation.call.id && /已停用.*高级代码入口/.test(issue.message)));
  assert.deepEqual(project, before);
});

test('旧库只读取指定版本并核对全部文件，不执行脚本或重写清单', async context => {
  const { directory, library } = await fixture(context), metadata = manifest();
  const marker = path.join(directory, 'executed.txt');
  const text = 'init python:\n    open(' + JSON.stringify(marker.replaceAll('\\', '/')) + ', "w").write("executed")\n' + body;
  metadata.files[0].sha256 = digest(text);
  const cached = path.join(library.root, runtimeExtensionCacheKey(metadata));
  const file = await writePackage(cached, metadata, { 'main.rpy': text });
  const before = await fs.readFile(file);
  const snapshot = await library.snapshot(metadata);
  assert.equal(snapshot.fingerprint, runtimeExtensionFingerprint(metadata));
  assert.deepEqual(snapshot.files, [{ path: 'main.rpy', bytes: Buffer.from(text) }]);
  assert.deepEqual(snapshot.manifestBytes, before);
  await assert.rejects(fs.stat(marker), { code: 'ENOENT' });
  await assert.rejects(library.snapshot({ ...metadata, author: '其他作者' }), /与作品清单不一致/);
  await fs.appendFile(path.join(cached, 'main.rpy'), '\n');
  await assert.rejects(library.snapshot(metadata), /文件已改变/);
  assert.deepEqual(await fs.readFile(file), before);
  await assert.rejects(fs.stat(marker), { code: 'ENOENT' });
});

test('历史版本相互独立，不用其他版本替代缺失或损坏的文件', async context => {
  const { library } = await fixture(context);
  const first = manifest(), second = manifest('1.0.1');
  await writePackage(path.join(library.root, runtimeExtensionCacheKey(first)), first);
  await assert.rejects(library.snapshot(second), { code: 'ENOENT' });
  const broken = path.join(library.root, runtimeExtensionCacheKey(second));
  const file = await writePackage(broken, second);
  await fs.writeFile(path.join(broken, 'main.rpy'), 'broken');
  await assert.rejects(library.snapshot(second), /文件已改变/);
  await fs.writeFile(file, '{broken');
  await assert.rejects(library.snapshot(second), /清单无效/);
  assert.deepEqual((await library.snapshot(first)).manifest, first);
});

test('另存旧工程保留缺包清单，已有扩展目录损坏时仍拒绝复制', async context => {
  const { directory, library } = await fixture(context), { project } = installed();
  context.after(configureRuntimeExtensionLibrary(library));
  const original = path.join(directory, 'original'), target = path.join(directory, 'copied', 'project.vns.json');
  await saveProject(path.join(original, 'project.vns.json'), project);
  const copied = await saveProject(target, project, original);
  assert.match(copied.compatibilityNotice ?? '', /已停用.*保留清单/);
  const loaded = await loadProject(target);
  assert.match(loaded.compatibilityNotice ?? '', /Godot 无法执行旧脚本/);
  assert.deepEqual(loaded.project.runtimeExtensions, project.runtimeExtensions);
  assert.deepEqual(loaded.project.blueprints, project.blueprints);
  await fs.mkdir(path.join(original, runtimeExtensionStorageDirectory, runtimeExtensionFingerprint(manifest())), { recursive: true });
  await writePackage(path.join(library.root, runtimeExtensionCacheKey(manifest())));
  await assert.rejects(saveProject(path.join(directory, 'incomplete', 'project.vns.json'), project, original), /旧版扩展文件缺失/);
});

test('工程另存完整复制旧库原始清单、嵌套文件、二进制和空文件，不复制清单外内容', async context => {
  const { directory, library } = await fixture(context), metadata = manifest();
  const files: Record<string, Buffer> = {
    'main.rpy': Buffer.from(body), 'data/内容.json': Buffer.from('{"旧版":true}'),
    'data/bytes.bin': Buffer.from([0, 255, 128, 13, 10]), 'data/empty.dat': Buffer.alloc(0),
  };
  metadata.files = Object.entries(files).map(([relative, bytes]) => ({ path: relative, sha256: digest(bytes) }));
  const cached = path.join(library.root, runtimeExtensionCacheKey(metadata));
  const manifestFile = await writePackage(cached, metadata, files);
  const rawManifest = Buffer.from(JSON.stringify(metadata, null, 4) + '\r\n\r\n');
  await fs.writeFile(manifestFile, rawManifest);
  await fs.writeFile(path.join(cached, 'unlisted.rpy'), '未登记');
  const project = createProject('历史工程');
  installRuntimeExtension(project, metadata);
  const original = path.join(directory, 'original'), copied = path.join(directory, 'copied');
  const second = path.join(directory, 'second'), file = 'project.vns.json';
  await saveProject(path.join(original, file), project);
  const release = configureRuntimeExtensionLibrary(library);
  context.after(release);
  await saveProject(path.join(copied, file), project, original);
  release();
  const loaded = (await loadProject(path.join(copied, file))).project;
  assert.deepEqual(loaded.runtimeExtensions, [metadata]);
  assert.deepEqual(loaded.blueprints, project.blueprints);
  await saveProject(path.join(second, file), loaded, copied);
  const fingerprint = runtimeExtensionFingerprint(metadata);
  for (const root of [copied, second]) {
    const local = path.join(root, runtimeExtensionStorageDirectory, fingerprint);
    const snapshot = await readRuntimeExtensionFolder(local);
    assert.equal(snapshot.fingerprint, fingerprint);
    assert.deepEqual(snapshot.manifestBytes, rawManifest);
    assert.deepEqual(Object.fromEntries(snapshot.files.map(item => [item.path, item.bytes])), files);
    await assert.rejects(fs.stat(path.join(local, 'unlisted.rpy')), { code: 'ENOENT' });
    assert.ok(!(await fs.readdir(path.dirname(local))).some(name => name.startsWith('.runtime-package-')));
  }
  const damaged = path.join(second, runtimeExtensionStorageDirectory, fingerprint, 'data/bytes.bin');
  await fs.writeFile(damaged, '外部修改');
  await assert.rejects(saveProject(path.join(second, file), loaded, copied), /文件已改变/);
  assert.equal(await fs.readFile(damaged, 'utf8'), '外部修改');
  assert.deepEqual(await fs.readFile(manifestFile), rawManifest);
});

test('历史包仍校验 UTF-8 和 Windows 库格式', async context => {
  const { directory } = await fixture(context), metadata = manifest();
  const invalid = Buffer.from([0xff, 0xfe, 0x00, 0x61]);
  metadata.files[0].sha256 = digest(invalid);
  await writePackage(directory, metadata, { 'main.rpy': invalid });
  await assert.rejects(readRuntimeExtensionFolder(directory), /UTF-8/);
  const invalidDll = Buffer.from('not a PE library'), withDll = manifest();
  withDll.files.push({ path: 'python-packages/native.dll', sha256: digest(invalidDll) });
  await writePackage(directory, withDll, { 'main.rpy': body, 'python-packages/native.dll': invalidDll });
  await assert.rejects(readRuntimeExtensionFolder(directory), /Windows 库格式/);
});
