import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject, projectSchema, type PassageNode, type Project } from '../src/core/model';
import { canonicalEditorPluginManifest, editorPluginCommandValues, editorPluginInfoSchema, editorPluginLimits, editorPluginManifestFile, editorPluginManifestSchema, editorPluginPreviewSchema, editorPluginResultSchema, editorPluginStorageDirectory, editorPluginValuesSchema, type EditorPluginManifest, type EditorPluginResult } from '../src/core/editor-plugin-schema';
import { editorPluginProjectSnapshot, planEditorPluginEdits } from '../src/core/editor-plugin-edits';
import { currentScriptText } from '../src/core/script-text';
import { applyTextScript, projectToText } from '../src/core/text-script';
import { validateProject } from '../src/core/validate';

const hash = 'a'.repeat(64);
const manifest = (): EditorPluginManifest => editorPluginManifestSchema.parse({
  formatVersion: 1, apiVersion: 1, id: 'studio.text-tools', name: '文本工具', version: '1.0.0', author: '示例作者', description: '手动执行编辑器命令', entry: 'main.cjs',
  permissions: ['project.read', 'project.propose'], files: [{ path: 'main.cjs', sha256: hash }], commands: [{ id: 'run', name: '执行', description: '整理文本', fields: [] }],
});
const result = (changes: EditorPluginResult['changes'], summary = '查看修改建议'): EditorPluginResult => ({ summary, messages: [], changes });
function fixture() {
  const project = createProject('插件测试'), node = project.nodes.find(item => item.kind === 'passage')!;
  project.assets.push({ id: 'voice', name: '开场配音', kind: 'audio', path: 'assets/voice.ogg' });
  project.characters.push({ id: 'river', name: '阿河', color: '#abcdef', expressions: [] });
  Object.assign(node.lines[0], { text: '原来的台词', speakerId: 'river', voiceId: 'voice', actions: [{ kind: 'pause', seconds: 0.5 }], textPresentation: { speed: 'duration', duration: 2 } });
  return { project, node, line: node.lines[0] };
}
const passage = (project: Project, id: string) => project.nodes.find(item => item.id === id) as PassageNode;

test('editor plugins use their own strict local manifest and catalog contracts', () => {
  assert.equal(editorPluginManifestFile, 'editor-plugin.vns.json');
  assert.equal(editorPluginStorageDirectory, 'editor');
  assert.equal(manifest().entry, 'main.cjs');
  assert.equal(editorPluginInfoSchema.parse({ manifest: manifest(), fingerprint: hash, directory: 'E:/library/editor/studio.text-tools/1.0.0', enabled: false }).enabled, false);
  for (const patch of [{ apiVersion: 2 }, { formatVersion: 2 }, { entry: 'other.cjs' }, { autoStart: true }, { id: '../escape' }, { version: '01.0.0' }, { permissions: ['filesystem.write'] }, { permissions: ['project.propose'] }, { permissions: ['project.read', 'project.read'] }, { files: [{ path: 'extra.txt', sha256: hash }] }]) {
    assert.equal(editorPluginManifestSchema.safeParse({ ...manifest(), ...patch }).success, false);
  }
});

test('plugin file declarations reject Windows aliases, traversal and overlapping paths', () => {
  for (const path of ['../main.cjs', '/main.cjs', 'C:/main.cjs', 'data\\main.cjs', 'data/NUL.txt', 'data/trailing .txt ', 'file:stream.txt', 'a//b.txt', 'payload.exe', editorPluginManifestFile]) {
    assert.equal(editorPluginManifestSchema.safeParse({ ...manifest(), files: [...manifest().files, { path, sha256: hash }] }).success, false, path);
  }
  assert.equal(editorPluginManifestSchema.safeParse({ ...manifest(), files: [{ path: 'main.cjs', sha256: hash }, { path: 'main.cjs/extra.json', sha256: hash }] }).success, false);
  assert.equal(editorPluginManifestSchema.safeParse({ ...manifest(), files: [...manifest().files, { path: 'Main.cjs', sha256: hash }] }).success, false);
  assert.equal(editorPluginManifestSchema.safeParse({ ...manifest(), files: [{ path: 'main.cjs', sha256: 'bad' }] }).success, false);
});

test('manifest form declarations validate default types, selection values and unique identities', () => {
  const base = manifest();
  for (const field of [
    { id: 'value', label: '数值', type: 'number', defaultValue: '1' },
    { id: 'value', label: '开关', type: 'boolean', defaultValue: 1 },
    { id: 'value', label: '选择', type: 'select', options: [{ label: '甲', value: 'a' }], defaultValue: 'b' },
    { id: 'value', label: '选择', type: 'select', options: [{ label: '甲', value: 'a' }, { label: '乙', value: 'a' }] },
    { id: 'value', label: '文本', type: 'text', options: [] },
    { id: 'constructor', label: '文本', type: 'text' },
  ]) assert.equal(editorPluginManifestSchema.safeParse({ ...base, commands: [{ ...base.commands[0], fields: [field] }] }).success, false);
  const field = { id: 'value', label: '文本', type: 'text' };
  assert.equal(editorPluginManifestSchema.safeParse({ ...base, commands: [{ ...base.commands[0], fields: [field, field] }] }).success, false);
  assert.equal(editorPluginManifestSchema.safeParse({ ...base, commands: [...base.commands, ...base.commands] }).success, false);
});

test('command values merge defaults while preserving explicit false, zero and optional omissions', () => {
  const source = manifest();
  source.commands[0].fields = [
    { id: 'prefix', label: '前缀', type: 'text', defaultValue: '章节' },
    { id: 'source', label: '正文', type: 'multiline', required: true },
    { id: 'enabled', label: '启用', type: 'boolean', defaultValue: true, required: true },
    { id: 'count', label: '数量', type: 'number', defaultValue: 5, required: true },
    { id: 'mode', label: '模式', type: 'select', defaultValue: 'simple', options: [{ label: '简单', value: 'simple' }, { label: '完整', value: 'full' }] },
    { id: 'optional', label: '可选文本', type: 'text' },
  ];
  const values = { source: '第一句\n第二句', enabled: false, count: 0 };
  assert.deepEqual(editorPluginCommandValues(source, 'run', values), { prefix: '章节', ...values, mode: 'simple' });
  assert.deepEqual(values, { source: '第一句\n第二句', enabled: false, count: 0 });
  assert.throws(() => editorPluginCommandValues(source, 'missing', values), /命令不存在/);
  assert.throws(() => editorPluginCommandValues(source, 'run', { ...values, extra: 'unknown' }), /不接受/);
  assert.throws(() => editorPluginCommandValues(source, 'run', { ...values, count: '2' }), /类型/);
  assert.throws(() => editorPluginCommandValues(source, 'run', { ...values, source: '  ' }), /正文/);
  assert.throws(() => editorPluginCommandValues(source, 'run', { ...values, mode: 'missing' }), /列表/);
  assert.throws(() => editorPluginCommandValues(source, 'run', {}), /正文/);
  assert.equal(editorPluginValuesSchema.safeParse({ count: Infinity }).success, false);
  assert.equal(editorPluginValuesSchema.safeParse(JSON.parse('{"__proto__":"bad"}')).success, false);
});

test('manifest fingerprints canonicalize object order and preserve actual code identity changes', () => {
  const source = manifest(), reordered = Object.fromEntries(Object.entries(source).reverse()) as EditorPluginManifest;
  reordered.files = source.files.map(file => ({ sha256: file.sha256, path: file.path }));
  assert.equal(canonicalEditorPluginManifest(source), canonicalEditorPluginManifest(reordered));
  const changed = structuredClone(source); changed.files[0].sha256 = 'b'.repeat(64);
  assert.notEqual(canonicalEditorPluginManifest(source), canonicalEditorPluginManifest(changed));
});

test('result contracts reject arbitrary writes and cap aggregate output and imported rows', () => {
  assert.deepEqual(editorPluginResultSchema.parse({ summary: '无修改' }), { summary: '无修改', messages: [], changes: [] });
  for (const change of [
    { kind: 'renameResource', resource: 'variable', id: 'counter', name: '计数' },
    { kind: 'renameResource', resource: 'blueprint', id: 'graph', name: '新名称' },
    { kind: 'renameResource', resource: 'asset', id: 'voice', name: '配音', path: 'changed.ogg' },
    { kind: 'setLineText', nodeId: 'node', lineId: 'line', text: '修改', speakerId: 'river' },
    { kind: 'appendChapter', name: '章节', passages: [] },
    { kind: 'appendChapter', name: '章节', passages: [{ name: '段落', lines: [{ id: 'injected', text: '正文' }] }] },
    { kind: 'set', path: ['entryId'], value: 'elsewhere' },
  ]) assert.equal(editorPluginResultSchema.safeParse({ summary: '修改', changes: [change] }).success, false);
  assert.equal(editorPluginResultSchema.safeParse({ summary: '修改', changes: new Array(editorPluginLimits.changes + 1).fill({ kind: 'renameResource', resource: 'asset', id: 'voice', name: '新名称' }) }).success, false);
  assert.equal(editorPluginResultSchema.safeParse({ summary: '修改', changes: new Array(70).fill({ kind: 'setLineText', nodeId: 'node', lineId: 'line', text: '字'.repeat(32768) }) }).success, false);
  assert.equal(editorPluginResultSchema.safeParse({ summary: '修改', changes: [{ kind: 'appendChapter', name: '新章', passages: [
    { name: '甲', lines: new Array(6000).fill({ text: '甲' }) }, { name: '乙', lines: new Array(6000).fill({ text: '乙' }) },
  ] }] }).success, false);
});

test('plugin target IDs follow project IDs without applying command name reservations', () => {
  for (const id of ['asset_1', 'n_0123456789abcdef', 'constructor', 'prototype', 'a'.repeat(64), 'Uppercase', 'asset-with-dashes', '91b50011-f1a3-4df0-8c9b-7f134063ce53', '', 'a'.repeat(65)]) {
    const expected = projectSchema.shape.id.safeParse(id).success;
    for (const changes of [
      [{ kind: 'renameResource', resource: 'asset', id, name: '新名称' }],
      [{ kind: 'setLineText', nodeId: id, lineId: id, text: '新台词' }],
      [{ kind: 'appendChapter', name: '新章', passages: [{ name: '段落', lines: [{ speakerId: id, text: '正文' }] }] }],
    ]) assert.equal(editorPluginResultSchema.safeParse({ summary: '修改', changes }).success, expected, id);
  }
  const { project, node, line } = fixture();
  project.assets[0].id = 'constructor'; line.voiceId = 'constructor';
  const changed = planEditorPluginEdits(project, result([{ kind: 'renameResource', resource: 'asset', id: 'constructor', name: '保留字资源的显示名' }]));
  assert.equal(changed.project.assets[0].id, 'constructor');
  assert.equal(changed.project.assets[0].name, '保留字资源的显示名');
  assert.equal(passage(changed.project, node.id).lines[0].voiceId, 'constructor');
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
});

test('preview contracts contain review data and identity but cannot carry a candidate project', () => {
  const preview = { token: 'review_token', pluginId: 'studio.text-tools', pluginName: '文本工具', commandId: 'run', fingerprint: hash, result: result([]), impacts: [], changed: false };
  assert.deepEqual(editorPluginPreviewSchema.parse(preview), preview);
  assert.equal(editorPluginPreviewSchema.safeParse({ ...preview, project: createProject() }).success, false);
  assert.equal(editorPluginPreviewSchema.safeParse({ ...preview, fingerprint: 'outdated' }).success, false);
});

test('resource renames update only names and preserve IDs, file paths, links and unrelated branches', () => {
  const { project, node } = fixture(), original = structuredClone(project);
  const edits: EditorPluginResult['changes'] = [
    { kind: 'renameResource', resource: 'asset', id: 'voice', name: '第一句配音' },
    { kind: 'renameResource', resource: 'character', id: 'river', name: '河生' },
    { kind: 'renameResource', resource: 'chapter', id: project.chapters[0].id, name: '序章' },
    { kind: 'renameResource', resource: 'scene', id: project.scenes[0].id, name: '渡口' },
    { kind: 'renameResource', resource: 'node', id: node.id, name: '见面' },
  ];
  const planned = planEditorPluginEdits(project, result(edits));
  assert.equal(planned.changed, true);
  assert.equal(planned.impacts.length, 5);
  assert.deepEqual(project, original);
  assert.deepEqual(planned.project.assets[0], { ...project.assets[0], name: '第一句配音' });
  assert.deepEqual(planned.project.characters[0], { ...project.characters[0], name: '河生' });
  assert.equal(planned.project.entryId, project.entryId);
  assert.equal(passage(planned.project, node.id).next, node.next);
  assert.strictEqual(planned.project.ui, project.ui);
  assert.strictEqual(planned.project.variables, project.variables);
  assert.equal(planned.project.schemaVersion, project.schemaVersion);
  assert.equal(planned.project.scriptText, undefined);
});

test('line changes keep identity, audio, staging and text effects attached to surviving words', () => {
  const { project, node, line } = fixture();
  line.text = '🙂清晨好'; line.textSpans = [{ start: 1, end: 3, style: { bold: true } }]; line.textPauses = [{ at: 3, seconds: 0.5 }];
  const before = structuredClone(line);
  const planned = planEditorPluginEdits(project, result([{ kind: 'setLineText', nodeId: node.id, lineId: line.id, text: '🙂又是清晨好' }]));
  const changed = passage(planned.project, node.id).lines[0];
  assert.equal(changed.id, before.id);
  assert.equal(changed.speakerId, before.speakerId);
  assert.equal(changed.voiceId, before.voiceId);
  assert.deepEqual(changed.actions, before.actions);
  assert.deepEqual(changed.textPresentation, before.textPresentation);
  assert.deepEqual(changed.textSpans, [{ start: 3, end: 5, style: { bold: true } }]);
  assert.deepEqual(changed.textPauses, [{ at: 5, seconds: 0.5 }]);
  assert.deepEqual(line, before);
});

test('chapter imports allocate host IDs, connect their own passages and keep existing entry and jumps', () => {
  const { project } = fixture(), original = structuredClone(project);
  const operation: EditorPluginResult['changes'][number] = { kind: 'appendChapter', name: '第二章', passages: [
    { name: '新的相遇', lines: [{ speakerId: 'river', text: '你来了。' }, { text: '风吹过渡口。' }] }, { name: '告别', lines: [{ text: '明日再见。' }] },
  ] };
  const first = planEditorPluginEdits(project, result([operation])), second = planEditorPluginEdits(project, result([operation]));
  assert.equal(first.project.entryId, original.entryId);
  assert.deepEqual(first.project.nodes.slice(0, original.nodes.length), original.nodes);
  const chapter = first.project.chapters.at(-1)!, scene = first.project.scenes.at(-1)!, added = first.project.nodes.slice(original.nodes.length);
  const nodes = added.filter((node): node is PassageNode => node.kind === 'passage'), ending = added.at(-1)!;
  assert.equal(chapter.name, '第二章'); assert.equal(scene.chapterId, chapter.id);
  assert.equal(nodes[0].sceneId, scene.id); assert.equal(nodes[0].next, nodes[1].id); assert.equal(nodes[1].next, ending.id);
  assert.equal(ending.kind, 'end'); assert.equal(ending.sceneId, scene.id);
  assert.equal(added.length, operation.passages.length + 1);
  assert.equal(nodes[0].lines[0].speakerId, 'river'); assert.equal(nodes[0].lines[1].speakerId, undefined);
  const ids = [chapter.id, scene.id, ending.id, ...nodes.flatMap(node => [node.id, ...node.lines.map(line => line.id)])];
  assert.equal(new Set(ids).size, ids.length);
  assert.notEqual(first.project.chapters.at(-1)!.id, second.project.chapters.at(-1)!.id);
  assert.deepEqual(validateProject(first.project).filter(issue => issue.severity === 'error'), []);
  assert.deepEqual(project, original);
});

test('invalid targets and silent staging reject the whole batch without mutation', () => {
  const { project, node, line } = fixture(), original = structuredClone(project);
  const rename: EditorPluginResult['changes'][number] = { kind: 'renameResource', resource: 'asset', id: 'voice', name: '合法改名' };
  for (const bad of [
    { kind: 'renameResource', resource: 'node', id: 'missing', name: '缺失' },
    { kind: 'setLineText', nodeId: node.id, lineId: 'missing', text: '缺失' },
    { kind: 'setLineText', nodeId: project.entryId, lineId: line.id, text: '错误模块' },
    { kind: 'appendChapter', name: '新章', passages: [{ name: '段落', lines: [{ speakerId: 'missing', text: '未知人物' }] }] },
  ] as EditorPluginResult['changes']) {
    assert.throws(() => planEditorPluginEdits(project, result([rename, bad])));
    assert.deepEqual(project, original);
  }
  line.silent = true;
  assert.throws(() => planEditorPluginEdits(project, result([{ kind: 'setLineText', nodeId: node.id, lineId: line.id, text: '隐藏文字' }])), /独立演出/);
});

test('duplicate target identities are rejected even if they already existed', () => {
  const { project } = fixture();
  project.assets.push({ ...project.assets[0], name: '重复标识' });
  const original = structuredClone(project);
  assert.throws(() => planEditorPluginEdits(project, result([{ kind: 'renameResource', resource: 'asset', id: 'voice', name: '改名' }])), /唯一/);
  assert.deepEqual(project, original);
});

test('empty, identical and cancelling changes do not create a new project or normalize text', () => {
  const { project, node, line } = fixture();
  project.scriptText = currentScriptText(projectToText(project) + '\n// 保留原样');
  for (const changes of [[], [{ kind: 'setLineText', nodeId: node.id, lineId: line.id, text: line.text }], [
    { kind: 'renameResource', resource: 'asset', id: 'voice', name: '临时名' }, { kind: 'renameResource', resource: 'asset', id: 'voice', name: '开场配音' },
  ]] as EditorPluginResult['changes'][]) {
    const planned = planEditorPluginEdits(project, result(changes));
    assert.equal(planned.changed, false); assert.strictEqual(planned.project, project); assert.deepEqual(planned.impacts, []);
  }
});

test('text edits materialize unsaved source and serialize stable dialogue and control flow', () => {
  const { project, node, line } = fixture();
  project.scriptText = currentScriptText(projectToText(project).replace('原来的台词', '尚未同步的手工台词'), '草稿.txt');
  const original = structuredClone(project);
  const planned = planEditorPluginEdits(project, result([{ kind: 'renameResource', resource: 'chapter', id: project.chapters[0].id, name: '手工草稿所在章' }]));
  assert.equal(passage(planned.project, node.id).lines[0].text, '尚未同步的手工台词');
  assert.equal(passage(planned.project, node.id).lines[0].id, line.id);
  assert.match(planned.project.scriptText!.content, /尚未同步的手工台词/);
  assert.match(planned.project.scriptText!.content, /手工草稿所在章/);
  assert.equal(planned.project.scriptText?.sourceName, '草稿.txt');
  const roundtrip = applyTextScript(planned.project, planned.project.scriptText!.content);
  assert.deepEqual(roundtrip.issues.filter(issue => issue.severity === 'error'), []);
  assert.equal(roundtrip.project.entryId, project.entryId);
  assert.deepEqual(roundtrip.project.nodes, planned.project.nodes);
  assert.deepEqual(project, original);
});

test('malformed unsaved text blocks proposals instead of replacing the draft', () => {
  const { project } = fixture();
  project.scriptText = currentScriptText(projectToText(project) + '\n@不存在的命令：不能删除');
  const original = structuredClone(project);
  assert.throws(() => planEditorPluginEdits(project, result([{ kind: 'renameResource', resource: 'asset', id: 'voice', name: '新名称' }])), /先修正当前剧本/);
  assert.deepEqual(project, original);
});

test('plugin snapshots detach data, materialize valid current text and retain unknown fields', () => {
  const { project, node, line } = fixture();
  Object.assign(project, { futureSettings: { keep: true } });
  Object.assign(line, { futureLine: { marks: [1, 2] } });
  const detached = editorPluginProjectSnapshot(project);
  assert.deepEqual(detached, project);
  assert.notStrictEqual(detached, project);
  passage(detached, node.id).lines[0].text = '插件内的临时修改';
  assert.equal(line.text, '原来的台词');
  project.scriptText = currentScriptText(projectToText(project).replace('原来的台词', '最新文本草稿'));
  const snapshot = editorPluginProjectSnapshot(project);
  assert.equal(passage(snapshot, node.id).lines[0].text, '最新文本草稿');
  assert.deepEqual((snapshot as unknown as Record<string, unknown>).futureSettings, { keep: true });
  assert.deepEqual((passage(snapshot, node.id).lines[0] as unknown as Record<string, unknown>).futureLine, { marks: [1, 2] });
  assert.equal(line.text, '原来的台词');
  project.scriptText.content += '\n@不存在的命令：禁止读取陈旧模型';
  assert.throws(() => editorPluginProjectSnapshot(project), /先修正当前剧本/);
  node.next = 'missing_exit';
  project.scriptText = currentScriptText(projectToText(project));
  assert.throws(() => editorPluginProjectSnapshot(project), /先修正当前剧本/);
});

test('unknown persisted fields and metadata survive text materialization and narrow edits', () => {
  const { project, node, line } = fixture();
  Object.assign(project, { futureSettings: { flag: true } });
  Object.assign(node, { futureNode: { selection: 'keep' } });
  Object.assign(line, { futureLine: { marks: [1, 2] } });
  Object.assign(line.actions[0], { futureAction: { amount: 3 } });
  project.chapters[0].flowchart = { visible: false, name: '原章节外观' };
  project.scriptText = currentScriptText(projectToText(project).replace('原来的台词', '草稿新内容'));
  const planned = planEditorPluginEdits(project, result([{ kind: 'renameResource', resource: 'asset', id: 'voice', name: '新的显示名' }]));
  assert.deepEqual((planned.project as unknown as Record<string, unknown>).futureSettings, { flag: true });
  const after = passage(planned.project, node.id);
  assert.deepEqual((after as unknown as Record<string, unknown>).futureNode, { selection: 'keep' });
  assert.deepEqual((after.lines[0] as unknown as Record<string, unknown>).futureLine, { marks: [1, 2] });
  assert.deepEqual((after.lines[0].actions[0] as unknown as Record<string, unknown>).futureAction, { amount: 3 });
  assert.deepEqual(planned.project.chapters[0].flowchart, project.chapters[0].flowchart);
  assert.equal(after.lines[0].text, '草稿新内容');
});

test('existing unrelated validation errors remain visible without blocking safe local edits', () => {
  const { project, node, line } = fixture();
  project.ui.components.push({ id: 'missing_image', kind: 'image', page: 'main', text: '', assetId: 'missing_asset', x: 0, y: 0, width: 0.5, height: 0.5 });
  const previous = validateProject(project).filter(issue => issue.severity === 'error');
  assert.ok(previous.length);
  const planned = planEditorPluginEdits(project, result([{ kind: 'setLineText', nodeId: node.id, lineId: line.id, text: '安全的对白修改' }]));
  assert.deepEqual(validateProject(planned.project).filter(issue => issue.severity === 'error'), previous);
  assert.deepEqual(planned.project.ui, project.ui);
});

test('existing missing references may move source rows without becoming new plugin errors', () => {
  const { project, node, line } = fixture();
  node.next = 'missing_exit';
  const previous = applyTextScript(project, projectToText(project)).issues.filter(issue => issue.severity === 'error');
  assert.ok(previous.length);
  const planned = planEditorPluginEdits(project, result([{ kind: 'setLineText', nodeId: node.id, lineId: line.id, text: '第一行\n第二行\n第三行' }]));
  const after = applyTextScript(planned.project, projectToText(planned.project)).issues.filter(issue => issue.severity === 'error');
  assert.deepEqual(after.map(issue => issue.message), previous.map(issue => issue.message));
  assert.notEqual(after[0].sourceLine, previous[0].sourceLine);
  assert.equal(passage(planned.project, node.id).next, 'missing_exit');
});

test('ambiguous readable action names use existing snapshots to retain their original targets', () => {
  const { project, node, line } = fixture();
  project.characters.push({ id: 'other', name: '另一个人', color: '#ffffff', expressions: [] });
  line.actions.push({ kind: 'hide', characterId: 'river', transition: 'dissolve' });
  const original = structuredClone(project);
  const planned = planEditorPluginEdits(project, result([
    { kind: 'setLineText', nodeId: node.id, lineId: line.id, text: '应保留原演出引用' },
    { kind: 'renameResource', resource: 'character', id: 'river', name: '另一个人' },
  ]));
  const content = projectToText(planned.project), parsed = applyTextScript(planned.project, content);
  assert.match(content, /@演出实例/);
  assert.deepEqual(parsed.issues.filter(issue => issue.severity === 'error'), []);
  assert.deepEqual(passage(parsed.project, node.id).lines[0].actions, line.actions);
  assert.equal(passage(parsed.project, node.id).lines[0].text, '应保留原演出引用');
  assert.deepEqual(project, original);
});

test('breaking a named effect command rejects a complete batch without losing authored content', () => {
  const { project, node, line } = fixture();
  project.characters.push({ id: 'other', name: '另一个人', color: '#ffffff', expressions: [] });
  project.effects.push({ id: 'hide_river', name: '隐藏阿河', commands: ['隐藏角色：阿河'] });
  line.actions.push({ kind: 'effect', effectId: 'hide_river' });
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  const original = structuredClone(project);
  assert.throws(() => planEditorPluginEdits(project, result([
    { kind: 'setLineText', nodeId: node.id, lineId: line.id, text: '不可部分生效' },
    { kind: 'renameResource', resource: 'character', id: 'river', name: '另一个人' },
  ])), /无法应用/);
  assert.deepEqual(project, original);
  assert.throws(() => planEditorPluginEdits(project, result([{ kind: 'renameResource', resource: 'chapter', id: project.chapters[0].id, name: '标题\n@返回标题界面' }])));
  assert.deepEqual(project, original);
});
