import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertContentWindowRevision, checkedContentWindowEdit, checkedContentWindowRemoval, contentWindowRequestSchema, contentWindowResultSchema, deletedContentWindowKeys, isContentWindowShortcut, prepareContentWindowEdit } from '../src/core/content-window';
import { contentState, createContentFolder, moveContent, projectContent, removeContentSelection, renameContent } from '../src/core/content-browser';
import { createProject } from '../src/core/model';
import { mutateProject } from '../src/core/project-mutation';
import { checkedBrowserResourceSelection, resourceDragSessionType, resourceDropMatches } from '../src/core/resource-session';

test('独立资源窗保留磁盘原件、未保存标记和保存后位置，不接受无关定位字段', () => {
  const location = { file: 'E:/project/assets/原名.vnsui.json', directory: false, temporary: false, source: 'project', modified: true, pendingFile: 'E:/project/assets/新名.vnsui.json' };
  assert.deepEqual(contentWindowResultSchema.parse({ ok: true, location }).location, location);
  assert.throws(() => contentWindowResultSchema.parse({ ok: true, location: { ...location, overwrite: true } }));
});

test('独立窗参数集改名与删除使用统一历史，删除不带走组内参数', () => {
  const project = createProject();
  project.parameterSets = [{ id: 'custom_parameters', name: '数值', kind: 'story' }];
  project.variables = [{ id: 'counter', name: '计数', type: 'number', initial: 4, persistent: false, parameterSetId: 'custom_parameters' }];
  const key = 'parameterSet:custom_parameters';
  const { patches } = prepareContentWindowEdit(project, draft => renameContent(draft, projectContent(draft).find(item => item.key === key)!, '游戏数值'));
  const renamed = mutateProject(project, checkedContentWindowEdit(project, patches));
  assert.equal(renamed.parameterSets?.[0].name, '游戏数值');
  assert.equal(project.parameterSets[0].name, '数值');
  const { next, patches: removal } = prepareContentWindowEdit(renamed, draft => { removeContentSelection(draft, [key]); });
  assert.deepEqual(deletedContentWindowKeys(renamed, next), [key]);
  assert.throws(() => checkedContentWindowEdit(renamed, removal), /身份必须通过删除确认/);
  assert.deepEqual(mutateProject(renamed, checkedContentWindowRemoval(renamed, renamed, [key])), next);
  assert.equal(next.variables[0].id, 'counter'); assert.equal(next.variables[0].initial, 4);
});

test('独立窗分享操作接受稳定资源键和票据，拒绝路径及自由文件写入参数', () => {
  const packet = (operation: unknown) => contentWindowRequestSchema.parse({ session: 'shared-session', revision: 1, operation });
  assert.equal(packet({ kind: 'exportResources', keys: ['parameterSet:parameters_story'], includeAssets: true }).operation.kind, 'exportResources');
  assert.equal(packet({ kind: 'locateContent', key: 'ui-page:ui:main', reveal: false }).operation.kind, 'locateContent');
  assert.equal(packet({ kind: 'importResourceShare', ticket: 'abc32497-c2f1-4b77-9059-36c16be7e72a', options: { assetMappings: { old: 'new' } } }).operation.kind, 'importResourceShare');
  assert.throws(() => packet({ kind: 'importResourceShare', ticket: '../outside', options: {} }));
  assert.throws(() => packet({ kind: 'exportResources', keys: ['asset:image'], includeAssets: true, file: '../outside' }));
});

test('独立窗从发送副本生成补丁，主窗保留未改分支和原始撤销快照', () => {
  const project = createProject();
  project.assets.push({ id: 'rain', kind: 'image', name: '小雨', path: 'assets/rain.png' });
  const satellite = structuredClone(project);
  const { patches, next } = prepareContentWindowEdit(satellite, draft => {
    const folder = createContentFolder(draft, '雨景');
    moveContent(draft, ['asset:rain'], folder);
    renameContent(draft, projectContent(draft).find(item => item.key === 'asset:rain')!, '雨幕');
    contentState(draft).favorites.push('asset:rain');
  });
  const packet = contentWindowRequestSchema.parse({ session: '当前作品', revision: 2, operation: { kind: 'edit', label: '整理素材', patches } });
  assert.equal(packet.operation.kind, 'edit');
  const applied = mutateProject(project, checkedContentWindowEdit(project, patches));
  assert.equal(applied.nodes, project.nodes); assert.deepEqual(applied.assets, next.assets); assert.deepEqual(applied.contentBrowser, next.contentBrowser);
  assert.equal(project.assets[0].name, '小雨'); assert.equal(project.contentBrowser, undefined);
});

test('拒绝旧作品、旧修订、越界补丁与不兼容字段，不会部分写入', () => {
  const current = { session: 'new', revision: 3 };
  assert.doesNotThrow(() => assertContentWindowRevision(current, current));
  assert.throws(() => assertContentWindowRevision(current, { ...current, session: 'old' }), /更新/);
  assert.throws(() => assertContentWindowRevision(current, { ...current, revision: 2 }), /重试/);
  const project = createProject();
  for (const path of [['name'], ['ui', 'components'], ['contentBrowser', '__proto__'], []]) {
    assert.throws(() => checkedContentWindowEdit(project, [{ op: 'replace', path, value: '坏数据' }]));
  }
  assert.throws(() => checkedContentWindowEdit(project, [{ op: 'replace', path: ['assets'], value: [{ id: 'bad' }] }]), /不兼容/);
  assert.equal(project.assets.length, 0);
});

test('Ctrl + 物理空格可覆盖输入法 Process 标记，但不误接普通合成键', () => {
  const event = { ctrlKey: true, metaKey: false, shiftKey: false, altKey: false, code: 'Space', key: 'Process', isComposing: true };
  assert.equal(isContentWindowShortcut(event), true);
  assert.equal(isContentWindowShortcut({ ...event, ctrlKey: false }), false);
  assert.equal(isContentWindowShortcut({ ...event, code: 'KeyK', key: ' ' }), false);
  assert.equal(isContentWindowShortcut({ ...event, altKey: true }), false);
  assert.equal(isContentWindowShortcut({ ...event, shiftKey: true }), false);
});

test('独立窗以同一资源键定位界面蓝图的设计、事件和动画，复制是显式主窗操作', () => {
  const stamp = { session: 'current-project', revision: 3 };
  for (const pageView of ['design', 'events', 'animation']) {
    const operation = { kind: 'open', key: 'ui-page:dialogue', pageView };
    assert.deepEqual(contentWindowRequestSchema.parse({ ...stamp, operation }).operation, operation);
  }
  assert.throws(() => contentWindowRequestSchema.parse({ ...stamp, operation: { kind: 'open', key: 'blueprint:dialogue', pageView: 'animation' } }));
  const operation = { kind: 'duplicateUiPage', pageId: 'dialogue' };
  assert.deepEqual(contentWindowRequestSchema.parse({ ...stamp, operation }).operation, operation);
  assert.throws(() => contentWindowRequestSchema.parse({ ...stamp, operation: { ...operation, patches: [] } }));
});

test('独立资源窗只可改自定义页名称，不能替换页面或触碰页面身份和组件', () => {
  const project = createProject();
  project.ui.customPages.push({ id: 'existing', name: '旧名', modal: true, components: [] });
  const { patches } = prepareContentWindowEdit(project, draft => {
    renameContent(draft, projectContent(draft).find(item => item.key === 'ui-page:existing')!, '新名');
  });
  const next = mutateProject(project, checkedContentWindowEdit(project, patches));
  assert.deepEqual(next.ui.customPages, [{ ...project.ui.customPages[0], name: '新名' }]);
  assert.equal(next.ui.components, project.ui.components);
  for (const path of [['ui', 'customPages', 0], ['ui', 'customPages', 0, 'id'], ['ui', 'customPages', 0, 'components']]) {
    assert.throws(() => checkedContentWindowEdit(project, [{ op: 'replace', path, value: '坏数据' }]));
  }
});

test('跨窗删除在主窗按资源身份重做，目录清理与剧情引用保护不依赖补丁范围', () => {
  const original = createProject(); original.assets.push({ id: 'rain', kind: 'image', name: '雨', path: 'rain.png' });
  const folder = createContentFolder(original, '天气')!; moveContent(original, ['asset:rain'], folder);
  const { next } = prepareContentWindowEdit(original, draft => { removeContentSelection(draft, ['folder:' + folder]); });
  const keys = deletedContentWindowKeys(original, next);
  assert.deepEqual(new Set(keys), new Set(['asset:rain', 'folder:' + folder]));
  assert.deepEqual(mutateProject(original, draft => { removeContentSelection(draft, keys); }), next);
  const changed = structuredClone(original), passage = changed.nodes.find(node => node.kind === 'passage')!;
  assert.equal(passage.kind, 'passage'); passage.lines[0].actions.push({ kind: 'background', assetId: 'rain', transition: 'none' });
  assert.throws(() => mutateProject(changed, draft => { removeContentSelection(draft, keys); }), /引用/);
  assert.equal(changed.assets.length, 1);
});

test('资源身份不能通过普通补丁删除或改名，整组失败时不污染原项目', () => {
  const before = createProject(); before.assets.push({ id: 'kept', kind: 'image', name: '保留', path: 'art.png' });
  const folder = createContentFolder(before, '保留目录')!;
  for (const patches of [prepareContentWindowEdit(before, draft => { draft.assets = []; }).patches,
    prepareContentWindowEdit(before, draft => { draft.assets[0].id = 'new'; }).patches,
    prepareContentWindowEdit(before, draft => { draft.contentBrowser!.folders = []; }).patches]) {
    assert.throws(() => checkedContentWindowEdit(before, patches), /身份必须通过删除确认/);
  }
  assert.equal(before.assets[0].id, 'kept'); assert.equal(before.contentBrowser?.folders[0].id, folder);
});

test('资源选择按会话验明存在的素材，明确清空不等于引用不存在的素材', () => {
  const project = { assets: [{ id: 'same' }] };
  assert.ok(checkedBrowserResourceSelection(project, 'new', { session: 'new', assetId: 'same' }));
  assert.ok(checkedBrowserResourceSelection(project, 'new', { session: 'new', assetId: null }));
  assert.ok(!checkedBrowserResourceSelection(project, 'new', { session: 'old', assetId: 'same' }));
  assert.ok(!checkedBrowserResourceSelection(project, 'new', { session: 'old', assetId: null }));
  assert.ok(!checkedBrowserResourceSelection(project, 'new', { session: 'new', assetId: 'missing' }));
});

test('所有内部资源拖放需要当前会话，真实文件及系统文字不受影响', () => {
  const transfer = (types: string[], stamp = '') => ({ types, getData: (type: string) => type === resourceDragSessionType ? stamp : 'same-id' });
  for (const type of ['application/vns-content', 'application/vns-folder', 'application/vns-asset', 'application/vns-character', 'application/vns-variable', 'application/vns-blueprint', 'application/vns-timeline', 'application/vns-scene', 'application/vns-prefab', 'application/vnd.vns.story-asset']) {
    assert.ok(resourceDropMatches(transfer([type, resourceDragSessionType], 'new'), 'new'));
    assert.ok(!resourceDropMatches(transfer([type, resourceDragSessionType], 'old'), 'new'));
    assert.ok(!resourceDropMatches(transfer([type]), 'new'));
  }
  assert.ok(resourceDropMatches(transfer(['Files', 'text/uri-list']), 'new'));
  assert.ok(resourceDropMatches(transfer(['text/plain']), 'new'));
});
