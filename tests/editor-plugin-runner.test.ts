import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { editorPluginCommandValues, editorPluginManifestSchema } from '../src/core/editor-plugin-schema';
import { createProject } from '../src/core/model';
import { editorPluginFingerprint, type EditorPluginSnapshot } from '../src/desktop/editor-plugin-library';
import { EditorPluginCancelledError, EditorPluginRunner } from '../src/desktop/editor-plugin-runner';

const workerPath = fileURLToPath(new URL('../src/desktop/editor-plugin-worker.ts', import.meta.url));
const loader = import.meta.resolve('tsx');
const runner = (options: { outputLimit?: number; resultLimit?: number } = {}) => new EditorPluginRunner({ workerPath, execArgv: ['--import', loader], ...options });
function snapshot(code: string, extra: Record<string, string> = {}, modify = false): EditorPluginSnapshot {
  const files = Object.entries({ 'main.cjs': code, ...extra }).map(([relative, source]) => ({ path: relative, bytes: Buffer.from(source) }));
  const manifest = editorPluginManifestSchema.parse({ formatVersion: 1, apiVersion: 1, id: 'test.runner', name: '运行测试', version: '1.0.0', author: '测试作者', description: '', entry: 'main.cjs', permissions: modify ? ['project.read', 'project.propose'] : ['project.read'], commands: [{ id: 'run', name: '执行', description: '', fields: [{ id: 'value', label: '输入', type: 'number', defaultValue: 2 }] }], files: files.map(file => ({ path: file.path, sha256: createHash('sha256').update(file.bytes).digest('hex') })) });
  return { manifest, fingerprint: editorPluginFingerprint(manifest), directory: path.dirname(workerPath), files };
}
const input = () => ({ commandId: 'run', values: { value: 5 }, project: createProject('原工程') });

test('editor runner launches the physical unpacked worker for an installed app archive path', async context => {
  const parent = path.resolve(process.env.VNS_TEST_TEMP_ROOT ?? 'artifacts/editor-plugins-scale-2026-11-26/unit-temp', 'editor-plugin-runner');
  await fs.mkdir(parent, { recursive: true });
  assert.equal((await fs.realpath(parent)).toLowerCase(), parent.toLowerCase());
  const directory = await fs.mkdtemp(path.join(parent, 'run-')), identity = await fs.lstat(directory);
  const archived = path.join(directory, 'resources/app.asar/dist-desktop/editor-plugin-worker.cjs');
  const unpacked = path.join(directory, 'resources/app.asar.unpacked/dist-desktop/editor-plugin-worker.cjs');
  const service = new EditorPluginRunner({ workerPath: archived });
  context.after(async () => {
    await service.dispose();
    assert.equal(path.dirname(directory).toLowerCase(), parent.toLowerCase());
    assert.equal((await fs.realpath(directory)).toLowerCase(), directory.toLowerCase());
    const current = await fs.lstat(directory); assert.ok(current.isDirectory() && !current.isSymbolicLink());
    assert.equal(current.ino, identity.ino); assert.equal(current.dev, identity.dev);
    await fs.rm(directory, { recursive: true, force: false });
  });
  await fs.mkdir(path.dirname(unpacked), { recursive: true });
  await fs.writeFile(unpacked, `process.once('message', () => process.send({ kind: 'result', json: JSON.stringify({ summary: '已启动解包文件', messages: [__filename] }) }));\n`);
  const result = await service.run(snapshot('module.exports.run = () => ({ summary: "输入" });'), input());
  assert.equal(result.summary, '已启动解包文件');
  assert.deepEqual(result.messages, [unpacked]);
  assert.equal(service.running, false);
});

test('editor runner executes verified entry and bundled modules without rereading source', async context => {
  const service = runner(); context.after(() => service.dispose());
  const request = input(), before = structuredClone(request.project);
  const source = snapshot(`module.exports.run = ({ values, project }) => { project.name = '插件内部修改'; return { summary: require('./helpers/add.cjs')(values.value), messages: [require('./data.json').message, require('node:path').basename('/a/b.txt')] }; };`, { 'helpers/add.cjs': `module.exports = value => '结果 ' + (value + 2);`, 'data.json': JSON.stringify({ message: '包内数据' }) });
  source.directory = path.resolve('does-not-exist-editor-plugin');
  const result = await service.run(source, request);
  assert.deepEqual(result, { summary: '结果 7', messages: ['包内数据', 'b.txt'], changes: [] });
  assert.deepEqual(request.project, before);
  assert.equal(service.running, false);
});

test('editor runner rejects unlisted dependencies and ordinary npm resolution', async context => {
  const service = runner(); context.after(() => service.dispose());
  for (const dependency of ['./unlisted.cjs', '../outside.cjs', 'unlisted-package']) {
    await assert.rejects(service.run(snapshot(`module.exports.run = () => require(${JSON.stringify(dependency)});`), input()), /未列出|不能离开|只支持 Node/);
    assert.equal(service.running, false);
  }
});

test('editor runner supports module cycles using already verified bytes', async context => {
  const service = runner(); context.after(() => service.dispose());
  const source = snapshot(`module.exports.name = '入口'; module.exports.run = () => ({ summary: require('./other.cjs').name });`, { 'other.cjs': `module.exports.name = require('./main.cjs').name + '循环';` });
  assert.equal((await service.run(source, input())).summary, '入口循环');
});

test('editor runner enforces declared proposal permission and result schema', async context => {
  const service = runner(); context.after(() => service.dispose());
  const code = `module.exports.run = () => ({ summary: '修改', changes: [{ kind: 'appendChapter', name: '新章节', passages: [{ name: '段落', lines: [{ text: '旁白' }] }] }] });`;
  await assert.rejects(service.run(snapshot(code), input()), /没有声明修改提案权限/);
  assert.equal((await service.run(snapshot(code, {}, true), input())).changes.length, 1);
  await assert.rejects(service.run(snapshot(`module.exports.run = () => ({ summary: '错误', changes: [{ kind: 'deleteEverything' }] });`), input()), /Invalid|invalid|kind/);
});

test('editor runner stops timed-out and cancelled processes then accepts another command', async context => {
  const service = runner(); context.after(() => service.dispose());
  const infinite = snapshot('module.exports.run = () => { while (true) {} };');
  await assert.rejects(service.run(infinite, input(), { timeoutMs: 350 }), /超过.*仍未完成/);
  assert.equal(service.running, false);
  const pending = service.run(infinite, input());
  const rejected = assert.rejects(pending, error => error instanceof EditorPluginCancelledError);
  await service.cancel(); await rejected;
  assert.equal(service.running, false);
  const result = await service.run(snapshot('module.exports.run = () => ({ summary: "恢复" });'), input());
  assert.equal(result.summary, '恢复');
});

test('editor runner handles pre-cancelled input and forbids parallel execution', async context => {
  const service = runner(); context.after(() => service.dispose());
  const controller = new AbortController(); controller.abort();
  const source = snapshot('module.exports.run = () => new Promise(() => {});');
  await assert.rejects(service.run(source, input(), { signal: controller.signal }), EditorPluginCancelledError);
  const active = service.run(source, input());
  const rejected = assert.rejects(active, EditorPluginCancelledError);
  await assert.rejects(service.run(source, input()), /已有编辑器插件/);
  await service.cancel(); await rejected;
});

test('editor runner bounds console output and serialized results', async context => {
  const noisy = runner({ outputLimit: 1024 }); context.after(() => noisy.dispose());
  await assert.rejects(noisy.run(snapshot(`module.exports.run = () => { while (true) process.stdout.write('x'.repeat(2048)); };`), input()), /输出过多/);
  const bounded = runner({ resultLimit: 1024 }); context.after(() => bounded.dispose());
  await assert.rejects(bounded.run(snapshot(`module.exports.run = () => ({ summary: '结果', messages: ['x'.repeat(2000)] });`), input()), /超过大小限制/);
});

test('editor runner reports thrown errors and early process exits without hanging', async context => {
  const service = runner(); context.after(() => service.dispose());
  await assert.rejects(service.run(snapshot(`throw new Error('加载错误');`), input()), /加载错误/);
  await assert.rejects(service.run(snapshot(`module.exports.run = async () => { throw new Error('异步错误'); };`), input()), /异步错误/);
  await assert.rejects(service.run(snapshot(`module.exports.run = () => process.exit(0);`), input()), /提前退出/);
  await service.dispose();
  await assert.rejects(service.run(snapshot(`module.exports.run = () => ({summary:'完成'});`), input()), /已关闭/);
});

test('generated editor source has executable text-import and naming commands', async context => {
  const { createEditorPluginSource, readEditorPluginFolder } = await import('../src/desktop/editor-plugin-library');
  const parent = path.resolve(process.env.VNS_TEST_TEMP_ROOT ?? 'artifacts/editor-plugins-scale-2026-11-26/unit-temp', 'editor-plugin-runner');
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
  const source = await readEditorPluginFolder(await createEditorPluginSource(directory)), service = runner();
  context.after(() => service.dispose());
  const project = createProject('工具样例'), statistics = await service.run(source, { commandId: 'statistics', values: {}, project });
  assert.equal(statistics.changes.length, 0); assert.ok(statistics.messages.length);
  const imported = await service.run(source, { commandId: 'import_text', values: editorPluginCommandValues(source.manifest, 'import_text', {}), project });
  assert.equal(imported.changes[0].kind, 'appendChapter');
  if (imported.changes[0].kind === 'appendChapter') assert.equal(imported.changes[0].passages.length, 2);
  project.assets.push({ id: 'example_asset', kind: 'image', name: '图片', path: 'assets/example.png' });
  const renamed = await service.run(source, { commandId: 'prefix_names', values: editorPluginCommandValues(source.manifest, 'prefix_names', {}), project });
  assert.deepEqual(renamed.changes, [{ kind: 'renameResource', resource: 'asset', id: 'example_asset', name: '整理_图片' }]);
});
