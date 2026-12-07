import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { aihongFlowStyleNames, aihongPresetName, aihongUiPageNames, renameAihongInterfaceExport, renameAihongTemplatePresetNames } from '../scripts/lib/aihong-ui-preset-names';
import type { ExtensionSource } from '../src/core/extension-package';
import { createProject, projectSchema, type UiPrefab } from '../src/core/model';
import { systemPageDisplayName } from '../src/core/ui-pages';

function fixture() {
  const project = createProject('哀鸿模板');
  project.schemaVersion = 43;
  project.ui.components = aihongUiPageNames.map(entry => ({ id: `${entry.sourceId}_owner`, page: entry.page, name: entry.name,
    kind: 'panel', objectRoot: true, text: '', x: .1, y: .2, width: .7, height: .6 }));
  project.assets = aihongFlowStyleNames.map(entry => ({ id: entry.imageId, name: entry.name, kind: 'image', path: `assets/${entry.imageId}.png` }));
  project.ui.flowStyles = aihongFlowStyleNames.map(entry => ({ id: entry.id, name: entry.name, skin: { idle: entry.imageId }, style: { fontSize: 28 } }));
  project.scriptText = { format: 'vns-text-1', content: '# 段落(样式="主线框【ai_flow_main】")：开始\n旁白：主线框是正文，不能改。\n# 段落(样式=回忆框)：回忆' };
  return project;
}

test('哀鸿模板只改十二个页面显示名及三个已知外观预设名，正文、身份、组件和素材不变', () => {
  const source = fixture(), before = structuredClone(source), result = renameAihongTemplatePresetNames(source);
  assert.deepEqual(source, before);
  assert.equal(result.changes.length, 15);
  assert.deepEqual(result.skipped, []);
  for (const entry of aihongUiPageNames) assert.equal(systemPageDisplayName(result.project, entry.page), `哀鸿 · ${entry.name}`);
  for (const entry of aihongFlowStyleNames) assert.equal(result.project.ui.flowStyles?.find(item => item.id === entry.id)?.name, `哀鸿 · ${entry.name}`);
  assert.equal(result.project.scriptText?.content, '# 段落(样式="哀鸿 · 主线框【ai_flow_main】")：开始\n旁白：主线框是正文，不能改。\n# 段落(样式="哀鸿 · 回忆框【ai_flow_memory】")：回忆');
  const restored = structuredClone(result.project);
  delete restored.ui.systemPageNames;
  restored.ui.flowStyles = before.ui.flowStyles;
  restored.scriptText = before.scriptText;
  assert.deepEqual(restored, before);
  assert.ok(projectSchema.safeParse(result.project).success);
  assert.deepEqual(renameAihongTemplatePresetNames(result.project), { project: result.project, changes: [], skipped: [] });
});

test('相似名称、作者改名、替换图片、停用页及同名冲突不触发哀鸿批量改名', () => {
  const source = fixture();
  source.ui.systemPageNames = { main: '我的首页', say: '哀鸿对话修改版' };
  source.ui.disabledPages = ['history'];
  source.ui.flowStyles![0].name = '我的主线框';
  source.ui.flowStyles![1].skin!.idle = 'my_picture';
  source.ui.flowStyles!.push({ id: 'custom_ending', name: '哀鸿 · 结局框' }, { id: 'similar', name: '主线框' });
  source.ui.components = source.ui.components.filter(component => component.page !== 'choice');
  source.ui.components.push({ id: 'custom_choice', page: 'choice', kind: 'panel', objectRoot: true, name: '哀鸿选项', text: '', x: 0, y: 0, width: 1, height: 1 });
  const result = renameAihongTemplatePresetNames(source);
  assert.equal(result.skipped.length, 4);
  for (const page of ['main', 'say', 'history', 'choice'] as const) assert.equal(systemPageDisplayName(result.project, page), systemPageDisplayName(source, page));
  assert.deepEqual(result.project.ui.flowStyles, source.ui.flowStyles);
  assert.deepEqual(result.project.ui.components, source.ui.components);
  assert.deepEqual(result.project.scriptText, source.scriptText);
});

function extensionFixture(): ExtensionSource {
  const project = fixture();
  const prefab: UiPrefab = { id: 'ai_popup', name: '确认框', version: 1, revision: 2, rootId: 'frame',
    components: [{ id: 'frame', kind: 'panel', page: 'custom', objectRoot: true, name: '窗口', text: '', x: 0, y: 0, width: 1, height: 1 }],
    graphs: [], animations: [], bindings: [], exposed: [] };
  project.ui.prefabs = [prefab, { ...structuredClone(prefab), id: 'unrelated', name: '自定义确认框' }];
  project.ui.prefabInstances = [{ id: 'instance', prefabId: prefab.id, pageId: 'ui:messageBox', rootId: 'live_frame',
    ids: { frame: 'live_frame' }, bindings: {}, baseline: structuredClone(prefab) }];
  return { project, manifest: { format: 'vns-extension', formatVersion: 2, id: 'local.aihong-interface', name: '哀鸿·界面', version: '1.0.2', author: '本机制作', license: '本机使用', description: '',
    project: '0'.repeat(64), files: [], dependencies: [], bindings: [], provides: [
      { kind: 'page', id: 'page_main', name: '标题页', slot: 'main' }, { kind: 'flowStyle', id: 'ai_flow_main', name: '主线框' },
      { kind: 'prefab', id: 'ai_popup', name: '确认框' }, { kind: 'component', id: 'shared', name: '通用组件' },
    ] } };
}

test('明确哀鸿界面包的交付副本补名前缀，预制体基准同步且未声明的用户资源不改', () => {
  const source = extensionFixture(), before = structuredClone(source), renamed = renameAihongInterfaceExport(source);
  assert.deepEqual(source, before);
  assert.deepEqual(renamed.manifest.provides.map(item => item.name), ['哀鸿 · 标题页', '哀鸿 · 主线框', '哀鸿 · 确认框', '通用组件']);
  assert.equal(renamed.project.ui.prefabs![0].name, '哀鸿 · 确认框');
  assert.equal(renamed.project.ui.prefabInstances![0].baseline.name, '哀鸿 · 确认框');
  assert.deepEqual(renamed.project.ui.prefabs![1], source.project.ui.prefabs![1]);
  assert.deepEqual(renamed.project.ui.prefabs![0], { ...source.project.ui.prefabs![0], name: '哀鸿 · 确认框' });
  assert.deepEqual(renamed.project.ui.prefabInstances![0], { ...source.project.ui.prefabInstances![0], baseline: { ...source.project.ui.prefabInstances![0].baseline, name: '哀鸿 · 确认框' } });
  assert.deepEqual(renamed.project.ui.components, source.project.ui.components);
  assert.deepEqual(renamed.project.assets, source.project.assets);
  assert.equal(renamed.manifest.project, createHash('sha256').update(JSON.stringify(renamed.project, null, 2) + '\n').digest('hex'));
  assert.deepEqual(renameAihongInterfaceExport(renamed), renamed);
});

test('同名的通用内置包和其他作者包保持原样，不以包含哀鸿文字判定来源', () => {
  for (const id of ['studio.base', 'author.aihong', 'local.aihong-performance']) {
    const source = extensionFixture();
    source.manifest.id = id;
    assert.equal(renameAihongInterfaceExport(source), source);
  }
  assert.equal(aihongPresetName('哀鸿 · 标题'), '哀鸿 · 标题');
});

test('过长名称在交付副本生成前拒绝，原包不受影响', () => {
  const source = extensionFixture();
  source.manifest.provides[0].name = '界'.repeat(120);
  const before = structuredClone(source);
  assert.throws(() => renameAihongInterfaceExport(source), /超过 120/);
  assert.deepEqual(source, before);
});
