import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject, type PassageNode, type Project } from '../src/core/model';
import type { ExtensionWindowContext } from '../src/core/extension-window';
import { editorPluginManifestSchema, type EditorPluginManifest, type EditorPluginResult, type EditorPluginValues } from '../src/core/editor-plugin-schema';
import { currentScriptText } from '../src/core/script-text';
import { projectToText } from '../src/core/text-script';
import { EditorPluginService } from '../src/desktop/editor-plugin-service';

const fingerprint = 'a'.repeat(64);
const previewLifetime = 10 * 60_000;
type VerifiedSource = { code: string };
type ExecutionInput = { commandId: string; values: EditorPluginValues; project: Project };
type Loader = (manifest: EditorPluginManifest, fingerprint: string) => Promise<VerifiedSource>;
type Executor = (source: VerifiedSource, input: ExecutionInput) => Promise<unknown>;

function manifest(permissions: EditorPluginManifest['permissions'] = ['project.read', 'project.propose']): EditorPluginManifest {
  return editorPluginManifestSchema.parse({
    formatVersion: 1, apiVersion: 1, id: 'studio.text-tools', name: '文本工具', version: '1.0.0', author: '示例作者', description: '手动执行编辑器命令', entry: 'main.cjs',
    permissions, files: [{ path: 'main.cjs', sha256: fingerprint }], commands: [{ id: 'run', name: '执行', description: '整理文本', fields: [] }],
  });
}

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => { resolve = resolvePromise; reject = rejectPromise; });
  return { promise, resolve, reject };
}

function fixture() {
  const project = createProject('编辑器工具服务测试');
  const passage = project.nodes.find((node): node is PassageNode => node.kind === 'passage')!;
  passage.lines[0].text = '原来的台词';
  const initial: ExtensionWindowContext = { project, sessionKey: 'editor-session', revision: 3, blockedReason: '', canSave: false };
  const identity = { sessionKey: initial.sessionKey, revision: initial.revision };
  const verified: VerifiedSource = { code: 'verified source' };
  const proposal: EditorPluginResult = { summary: '更新一句台词', messages: [], changes: [{ kind: 'setLineText', nodeId: passage.id, lineId: passage.lines[0].id, text: '新的台词' }] };
  const loads: { manifest: EditorPluginManifest; fingerprint: string }[] = [];
  const executions: { source: VerifiedSource; input: ExecutionInput }[] = [];
  let context: ExtensionWindowContext | undefined = initial;
  let clock = 42_000, cancelCalls = 0;
  let load: Loader = async () => verified;
  let execute: Executor = async () => proposal;
  const service = new EditorPluginService<VerifiedSource>({
    context: () => context,
    load: async (sourceManifest, sourceFingerprint) => { loads.push({ manifest: sourceManifest, fingerprint: sourceFingerprint }); return load(sourceManifest, sourceFingerprint); },
    execute: async (source, input) => { executions.push({ source, input }); return execute(source, input); },
    cancel: async () => { cancelCalls++; },
    now: () => clock,
  });
  return {
    service, project, passage, initial, identity, verified, proposal, loads, executions,
    get cancelCalls() { return cancelCalls; },
    setContext(value: ExtensionWindowContext | undefined) { context = value; },
    setLoad(implementation: Loader) { load = implementation; },
    setExecute(implementation: Executor) { execute = implementation; },
    advance(milliseconds: number) { clock += milliseconds; },
    run(sourceManifest = manifest()) { return service.run(sourceManifest, fingerprint, 'run', {}, identity); },
  };
}

test('read-only tools receive an isolated snapshot and expose a report without an applicable project', async () => {
  const state = fixture(), original = structuredClone(state.project), sourceManifest = manifest(['project.read']);
  state.setExecute(async (source, input) => {
    assert.strictEqual(source, state.verified);
    assert.notStrictEqual(input.project, state.project);
    assert.notStrictEqual(input.project.nodes, state.project.nodes);
    input.project.name = '插件私有快照';
    const passage = input.project.nodes.find((node): node is PassageNode => node.kind === 'passage')!;
    passage.lines[0].text = '仅改私有快照';
    return { summary: '找到一行台词', messages: ['没有提出修改。'] };
  });
  const preview = await state.run(sourceManifest);
  assert.equal(preview.changed, false);
  assert.deepEqual(preview.impacts, []);
  assert.deepEqual(preview.result, { summary: '找到一行台词', messages: ['没有提出修改。'], changes: [] });
  assert.equal(Object.hasOwn(preview, 'project'), false);
  assert.equal(preview.pluginId, sourceManifest.id);
  assert.equal(preview.pluginName, sourceManifest.name);
  assert.equal(preview.commandId, 'run');
  assert.equal(preview.fingerprint, fingerprint);
  assert.ok(preview.token);
  assert.equal(state.loads.length, 2);
  for (const loaded of state.loads) { assert.deepEqual(loaded.manifest, sourceManifest); assert.equal(loaded.fingerprint, fingerprint); }
  await assert.rejects(state.service.take(preview.token, state.identity), /预览已过期/);
  assert.equal(state.loads.length, 2);
  assert.deepEqual(state.project, original);
});

test('execution receives the selected command and normalized fields without mutating caller values', async () => {
  const state = fixture(), sourceManifest = manifest();
  sourceManifest.commands[0].fields = [
    { id: 'prefix', label: '前缀', type: 'text', defaultValue: '章节' },
    { id: 'count', label: '数量', type: 'number', defaultValue: 5 },
    { id: 'enabled', label: '启用', type: 'boolean', defaultValue: true },
  ];
  const values = { count: 0, enabled: false };
  state.setExecute(async () => ({ summary: '仅查看' }));
  await state.service.run(sourceManifest, fingerprint, 'run', values, state.identity);
  assert.equal(state.executions.length, 1);
  assert.equal(state.executions[0].input.commandId, 'run');
  assert.deepEqual(state.executions[0].input.values, { prefix: '章节', count: 0, enabled: false });
  assert.deepEqual(values, { count: 0, enabled: false });
});

test('execution reads the latest valid script draft as an isolated model snapshot', async () => {
  const state = fixture();
  const content = projectToText(state.project).replace('原来的台词', '尚未应用到模型的台词');
  state.project.scriptText = currentScriptText(content, '当前草稿.txt');
  const original = structuredClone(state.project);
  state.setExecute(async (_source, input) => {
    const passage = input.project.nodes.find((node): node is PassageNode => node.kind === 'passage')!;
    assert.equal(passage.id, state.passage.id);
    assert.equal(passage.lines[0].id, state.passage.lines[0].id);
    assert.equal(passage.lines[0].text, '尚未应用到模型的台词');
    assert.equal(input.project.scriptText?.content, content);
    assert.notStrictEqual(passage, state.passage);
    passage.lines[0].text = '插件私有模型改动';
    return { summary: '读取当前草稿，未提出修改' };
  });
  const preview = await state.run(manifest(['project.read']));
  assert.equal(preview.changed, false);
  assert.equal(state.passage.lines[0].text, '原来的台词');
  assert.deepEqual(state.project, original);
});

test('invalid command, input and identity cannot reach the plugin loader or executor', async () => {
  const attempts = [
    { commandId: 'missing', values: {}, identity: { sessionKey: 'editor-session', revision: 3 } },
    { commandId: 'run', values: { undeclared: '正文' }, identity: { sessionKey: 'editor-session', revision: 3 } },
    { commandId: 'run', values: {}, identity: { sessionKey: 'editor-session', revision: -1 } },
    { commandId: 'run', values: {}, identity: { sessionKey: 'editor-session', revision: 3, project: {} } },
    { commandId: 'run', values: {}, identity: { sessionKey: 'other-session', revision: 3 } },
  ];
  for (const attempt of attempts) {
    const state = fixture();
    await assert.rejects(state.service.run(manifest(), fingerprint, attempt.commandId, attempt.values, attempt.identity));
    assert.equal(state.loads.length, 0);
    assert.equal(state.executions.length, 0);
  }
});

test('missing or blocked editor context rejects a run before loading code', async () => {
  for (const blocked of [false, true]) {
    const state = fixture();
    state.setContext(blocked ? { ...state.initial, blockedReason: '请先结束当前导入。' } : undefined);
    await assert.rejects(state.run(), blocked ? /结束当前导入/ : /作品已变化/);
    assert.equal(state.loads.length, 0);
    assert.equal(state.executions.length, 0);
  }
});

test('编辑器工具读取未保存的当前副本，作品内容改变后不能领取旧预览', async () => {
  const state = fixture();
  const project = { ...state.project, name: '尚未保存的项目名称' };
  const unsaved = { ...state.initial, project, canSave: true };
  state.setContext(unsaved);
  const preview = await state.run();
  assert.equal(preview.changed, true);
  assert.equal(state.executions[0].input.project.name, project.name);
  assert.notStrictEqual(state.executions[0].input.project, project);
  const loadCount = state.loads.length, executionCount = state.executions.length;
  state.setContext({ ...unsaved, revision: unsaved.revision + 1 });
  await assert.rejects(state.service.take(preview.token, state.identity), /作品已变化/);
  assert.equal(state.loads.length, loadCount);
  assert.equal(state.executions.length, executionCount);
  state.setContext(unsaved);
  const applied = await state.service.take(preview.token, state.identity);
  assert.equal(applied.project.name, project.name);
  assert.equal(project.nodes, state.project.nodes);
});

test('a modification preview leaves the source unchanged and can be taken exactly once', async () => {
  const state = fixture(), original = structuredClone(state.project);
  const preview = await state.run();
  assert.equal(preview.changed, true);
  assert.deepEqual(preview.result, state.proposal);
  assert.equal(preview.impacts.length, 1);
  assert.equal(Object.hasOwn(preview, 'project'), false);
  assert.deepEqual(state.project, original);
  const applied = await state.service.take(preview.token, state.identity);
  const passage = applied.project.nodes.find((node): node is PassageNode => node.kind === 'passage')!;
  assert.equal(passage.id, state.passage.id);
  assert.equal(passage.lines[0].id, state.passage.lines[0].id);
  assert.equal(passage.lines[0].text, '新的台词');
  assert.equal(applied.project.entryId, original.entryId);
  assert.match(applied.message, /可在主编辑器撤销/);
  assert.equal(state.loads.length, 3);
  assert.equal(state.executions.length, 1);
  await assert.rejects(state.service.take(preview.token, state.identity), /预览已过期/);
  assert.equal(state.loads.length, 3);
  assert.deepEqual(state.project, original);
});

test('chapter IDs are allocated during preview and taking the proposal does not allocate replacements', async context => {
  const state = fixture(), original = structuredClone(state.project), generated: string[] = [];
  const randomUUID = globalThis.crypto.randomUUID.bind(globalThis.crypto);
  const allocation = context.mock.method(globalThis.crypto, 'randomUUID', () => {
    const value = randomUUID();
    generated.push(value.replaceAll('-', ''));
    return value;
  });
  state.setExecute(async () => ({ summary: '导入第二章', changes: [{ kind: 'appendChapter', name: '第二章', passages: [
    { name: '新相遇', lines: [{ text: '你好。' }, { text: '渡口起风。' }] },
    { name: '再见', lines: [{ text: '明日再见。' }] },
  ] }] }));
  const preview = await state.run();
  const allocationsAtPreview = allocation.mock.callCount();
  assert.ok(allocationsAtPreview > 0);
  assert.equal(preview.changed, true);
  assert.equal(state.project.chapters.length, original.chapters.length);
  const applied = await state.service.take(preview.token, state.identity);
  assert.equal(allocation.mock.callCount(), allocationsAtPreview);
  const chapter = applied.project.chapters.at(-1)!, scene = applied.project.scenes.at(-1)!;
  const added = applied.project.nodes.slice(original.nodes.length);
  const passages = added.filter((node): node is PassageNode => node.kind === 'passage');
  const ending = added.find(node => node.kind === 'end');
  assert.ok(ending);
  assert.equal(added.length, 3);
  assert.equal(chapter.name, '第二章');
  assert.equal(scene.chapterId, chapter.id);
  assert.equal(passages.length, 2);
  assert.equal(passages[0].sceneId, scene.id);
  assert.equal(passages[0].next, passages[1].id);
  assert.equal(passages[1].next, ending.id);
  const identifiers = [chapter.id, scene.id, ending.id, ...passages.flatMap(passage => [passage.id, ...passage.lines.map(line => line.id)])];
  assert.equal(new Set(identifiers).size, identifiers.length);
  for (const identifier of identifiers) assert.ok(generated.some(value => identifier.endsWith(`_${value}`)), identifier);
  assert.equal(applied.project.entryId, original.entryId);
  assert.equal(state.executions.length, 1);
  assert.deepEqual(state.project, original);
});

test('an incorrect token cannot consume or reload the valid pending preview', async () => {
  const state = fixture(), preview = await state.run();
  await assert.rejects(state.service.take('wrong-token', state.identity), /预览已过期/);
  assert.equal(state.loads.length, 2);
  const applied = await state.service.take(preview.token, state.identity);
  assert.notStrictEqual(applied.project, state.project);
  assert.equal(state.loads.length, 3);
});

const changedContexts: { name: string; change: (context: ExtensionWindowContext) => ExtensionWindowContext }[] = [
  { name: 'revision', change: context => ({ ...context, revision: context.revision + 1 }) },
  { name: 'session', change: context => ({ ...context, sessionKey: 'next-session' }) },
  { name: 'project content', change: context => ({ ...context, project: { ...context.project, name: '更改后的作品' } }) },
  { name: 'project identity', change: context => ({ ...context, project: { ...context.project, id: 'project_other' } }) },
];
for (const changed of changedContexts) {
  test(`a changed ${changed.name} rejects a previous preview even with the caller's current identity`, async () => {
    const state = fixture(), preview = await state.run(), next = changed.change(state.initial);
    state.setContext(next);
    await assert.rejects(state.service.take(preview.token, { sessionKey: next.sessionKey, revision: next.revision }), /作品已变化/);
    assert.equal(state.loads.length, 2);
    assert.equal(state.executions.length, 1);
    assert.equal(state.passage.lines[0].text, '原来的台词');
  });
}

test('an equivalent immutable context snapshot keeps a preview valid', async () => {
  const state = fixture(), preview = await state.run();
  state.setContext(structuredClone(state.initial));
  const applied = await state.service.take(preview.token, state.identity);
  assert.notStrictEqual(applied.project, state.project);
  assert.equal(state.loads.length, 3);
});

test('a blocked context prevents taking a preview before its final code verification', async () => {
  const state = fixture(), preview = await state.run();
  state.setContext({ ...state.initial, blockedReason: '正在切换作品。' });
  await assert.rejects(state.service.take(preview.token, state.identity), /正在切换作品/);
  assert.equal(state.loads.length, 2);
  assert.equal(state.passage.lines[0].text, '原来的台词');
});

test('a preview is usable before its lifetime and expires at the deadline', async () => {
  const available = fixture(), availablePreview = await available.run();
  available.advance(previewLifetime - 1);
  assert.ok((await available.service.take(availablePreview.token, available.identity)).project);
  const expired = fixture(), expiredPreview = await expired.run();
  expired.advance(previewLifetime);
  await assert.rejects(expired.service.take(expiredPreview.token, expired.identity), /过期/);
  assert.equal(expired.loads.length, 2);
  assert.equal(expired.passage.lines[0].text, '原来的台词');
});

test('a preview that expires during final verification cannot return a prepared project', async () => {
  const state = fixture(), preview = await state.run(), verification = deferred<VerifiedSource>();
  state.setLoad(async () => verification.promise);
  const taking = state.service.take(preview.token, state.identity);
  const rejected = assert.rejects(taking, /过期|失效/);
  assert.equal(state.loads.length, 3);
  state.advance(previewLifetime + 1);
  verification.resolve(state.verified);
  await rejected;
  assert.equal(state.passage.lines[0].text, '原来的台词');
});

test('cancelling an initial load skips execution and retains mutual exclusion until the old run exits', async () => {
  const state = fixture(), loading = deferred<VerifiedSource>();
  state.setLoad(async () => loading.promise);
  const running = state.run(), rejected = assert.rejects(running, /已取消/);
  await state.service.cancel();
  await assert.rejects(state.run(), /另一个编辑器工具仍在运行/);
  assert.equal(state.cancelCalls, 1);
  assert.equal(state.loads.length, 1);
  loading.resolve(state.verified);
  await rejected;
  assert.equal(state.executions.length, 0);
  assert.equal(state.passage.lines[0].text, '原来的台词');
  state.setLoad(async () => state.verified);
  assert.equal((await state.run()).changed, true);
});

test('cancelling an executing command ignores a late valid result and does not publish a preview', async () => {
  const state = fixture(), executionStarted = deferred(), result = deferred<unknown>();
  state.setExecute(async () => { executionStarted.resolve(); return result.promise; });
  const running = state.run(), rejected = assert.rejects(running, /已取消/);
  await executionStarted.promise;
  await assert.rejects(state.run(), /另一个编辑器工具仍在运行/);
  await state.service.cancel();
  await assert.rejects(state.run(), /另一个编辑器工具仍在运行/);
  result.resolve(state.proposal);
  await rejected;
  assert.equal(state.cancelCalls, 1);
  assert.equal(state.loads.length, 1);
  assert.equal(state.executions.length, 1);
  assert.equal(state.passage.lines[0].text, '原来的台词');
  await assert.rejects(state.service.take('cancelled-preview', state.identity), /预览已过期/);
  state.setExecute(async () => state.proposal);
  assert.equal((await state.run()).changed, true);
});

test('cancelling the second code verification prevents an otherwise valid result becoming a preview', async () => {
  const state = fixture(), verificationStarted = deferred(), verification = deferred<VerifiedSource>();
  state.setLoad(async () => {
    if (state.loads.length === 2) { verificationStarted.resolve(); return verification.promise; }
    return state.verified;
  });
  const running = state.run(), rejected = assert.rejects(running, /已取消/);
  await verificationStarted.promise;
  await state.service.cancel();
  verification.resolve(state.verified);
  await rejected;
  assert.equal(state.executions.length, 1);
  assert.equal(state.loads.length, 2);
  assert.equal(state.passage.lines[0].text, '原来的台词');
});

test('contextChanged cancels a loading operation when its editor session is replaced', async () => {
  const state = fixture(), loading = deferred<VerifiedSource>();
  state.setLoad(async () => loading.promise);
  const running = state.run(), rejected = assert.rejects(running, /取消|变化/);
  const next = { ...state.initial, sessionKey: 'next-session' };
  state.setContext(next);
  state.service.contextChanged(next);
  assert.equal(state.cancelCalls, 1);
  loading.resolve(state.verified);
  await rejected;
  assert.equal(state.executions.length, 0);
});

test('a content change during loading prevents execution without relying on a contextChanged callback', async () => {
  const state = fixture(), loading = deferred<VerifiedSource>();
  state.setLoad(async () => loading.promise);
  const running = state.run(), rejected = assert.rejects(running, /作品内容已变化/);
  state.setContext({ ...state.initial, project: { ...state.project, name: '异步期间编辑' } });
  loading.resolve(state.verified);
  await rejected;
  assert.equal(state.executions.length, 0);
  assert.equal(state.cancelCalls, 0);
});

test('a revision change during execution rejects its late result before the second code load', async () => {
  const state = fixture(), executionStarted = deferred(), result = deferred<unknown>();
  state.setExecute(async () => { executionStarted.resolve(); return result.promise; });
  const running = state.run(), rejected = assert.rejects(running, /作品已变化/);
  await executionStarted.promise;
  state.setContext({ ...state.initial, revision: state.initial.revision + 1 });
  result.resolve(state.proposal);
  await rejected;
  assert.equal(state.loads.length, 1);
  assert.equal(state.passage.lines[0].text, '原来的台词');
});

test('undeclared proposal permission rejects changes and releases the run for a permitted retry', async () => {
  const state = fixture(), original = structuredClone(state.project);
  await assert.rejects(state.run(manifest(['project.read'])), /未声明提出作品修改的权限/);
  assert.equal(state.loads.length, 1);
  assert.equal(state.executions.length, 1);
  assert.deepEqual(state.project, original);
  await assert.rejects(state.service.take('unauthorized-preview', state.identity), /预览已过期/);
  assert.equal((await state.run()).changed, true);
});

test('a disabled plugin rejected by the first load never executes and can run after it is enabled', async () => {
  const state = fixture(), disabled = new Error('编辑器插件已停用。');
  state.setLoad(async () => { throw disabled; });
  await assert.rejects(state.run(), error => error === disabled);
  assert.equal(state.executions.length, 0);
  assert.equal(state.loads.length, 1);
  state.setLoad(async () => state.verified);
  assert.equal((await state.run()).changed, true);
});

test('a failed second fingerprint verification exposes no new preview and invalidates the older proposal', async () => {
  const state = fixture(), older = await state.run(), changedCode = new Error('插件文件指纹已变化。');
  state.setLoad(async () => { if (state.loads.length === 4) throw changedCode; return state.verified; });
  await assert.rejects(state.run(), error => error === changedCode);
  assert.equal(state.loads.length, 4);
  assert.equal(state.executions.length, 2);
  await assert.rejects(state.service.take(older.token, state.identity), /预览已过期/);
  assert.equal(state.loads.length, 4);
  assert.equal(state.passage.lines[0].text, '原来的台词');
  state.setLoad(async () => state.verified);
  assert.equal((await state.run()).changed, true);
});

test('disabling a plugin after preview rejects taking its prepared modifications', async () => {
  const state = fixture(), preview = await state.run(), disabled = new Error('编辑器插件已停用。');
  state.setLoad(async () => { throw disabled; });
  await assert.rejects(state.service.take(preview.token, state.identity), error => error === disabled);
  assert.equal(state.loads.length, 3);
  assert.equal(state.executions.length, 1);
  assert.equal(state.passage.lines[0].text, '原来的台词');
});

test('only one simultaneous take can consume the same preview', async () => {
  const state = fixture(), preview = await state.run(), verification = deferred<VerifiedSource>();
  state.setLoad(async () => verification.promise);
  const first = state.service.take(preview.token, state.identity), second = state.service.take(preview.token, state.identity);
  const completed = Promise.allSettled([first, second]);
  verification.resolve(state.verified);
  const outcomes = await completed;
  assert.equal(outcomes.filter(outcome => outcome.status === 'fulfilled').length, 1);
  const rejected = outcomes.find(outcome => outcome.status === 'rejected');
  assert.ok(rejected && rejected.status === 'rejected');
  assert.match(String(rejected.reason), /预览已失效/);
  assert.equal(state.executions.length, 1);
  await assert.rejects(state.service.take(preview.token, state.identity), /预览已过期/);
  assert.equal(state.passage.lines[0].text, '原来的台词');
});

test('cancelling a pending take during verification prevents returning a project', async () => {
  const state = fixture(), preview = await state.run(), verification = deferred<VerifiedSource>();
  state.setLoad(async () => verification.promise);
  const taking = state.service.take(preview.token, state.identity), rejected = assert.rejects(taking, /预览已失效/);
  await state.service.cancel();
  verification.resolve(state.verified);
  await rejected;
  assert.equal(state.cancelCalls, 1);
  await assert.rejects(state.service.take(preview.token, state.identity), /预览已过期/);
  assert.equal(state.loads.length, 3);
  assert.equal(state.passage.lines[0].text, '原来的台词');
});

test('a context change during final verification invalidates the project prepared for an older revision', async () => {
  const state = fixture(), preview = await state.run(), verification = deferred<VerifiedSource>();
  state.setLoad(async () => verification.promise);
  const taking = state.service.take(preview.token, state.identity), rejected = assert.rejects(taking, /作品已变化/);
  state.setContext({ ...state.initial, revision: state.initial.revision + 1 });
  verification.resolve(state.verified);
  await rejected;
  assert.equal(state.passage.lines[0].text, '原来的台词');
});

test('a newer run supersedes a previously returned preview token', async () => {
  const state = fixture(), older = await state.run(), newer = await state.run();
  assert.notEqual(newer.token, older.token);
  await assert.rejects(state.service.take(older.token, state.identity), /预览已过期/);
  assert.equal(state.loads.length, 4);
  assert.ok((await state.service.take(newer.token, state.identity)).project);
  assert.equal(state.executions.length, 2);
});

test('cancelling a completed preview removes its apply capability', async () => {
  const state = fixture(), preview = await state.run();
  await state.service.cancel();
  await assert.rejects(state.service.take(preview.token, state.identity), /预览已过期/);
  assert.equal(state.cancelCalls, 1);
  assert.equal(state.loads.length, 2);
});

test('execution failures and invalid returned edits release the run without changing the source', async () => {
  const outputs: unknown[] = [
    { summary: '非法写入', changes: [{ kind: 'set', path: ['name'], value: '绕过预览' }] },
    { summary: '失效目标', changes: [{ kind: 'setLineText', nodeId: 'missing_node', lineId: 'missing_line', text: '新文字' }] },
  ];
  for (const output of outputs) {
    const state = fixture(), original = structuredClone(state.project);
    state.setExecute(async () => output);
    await assert.rejects(state.run());
    assert.deepEqual(state.project, original);
    state.setExecute(async () => state.proposal);
    assert.equal((await state.run()).changed, true);
  }
  const failed = fixture(), failure = new Error('工具执行失败。');
  failed.setExecute(async () => { throw failure; });
  await assert.rejects(failed.run(), error => error === failure);
  assert.equal(failed.loads.length, 1);
  failed.setExecute(async () => failed.proposal);
  assert.equal((await failed.run()).changed, true);
});
