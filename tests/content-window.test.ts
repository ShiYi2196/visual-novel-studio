import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertContentWindowRevision, checkedContentWindowEdit, checkedContentWindowRemoval, contentWindowRequestSchema, deletedContentWindowKeys, isContentWindowShortcut, prepareContentWindowEdit } from '../src/core/content-window';
import { contentState, createContentFolder, moveContent, projectContent, removeContentSelection, renameContent } from '../src/core/content-browser';
import { createProject } from '../src/core/model';
import { mutateProject } from '../src/core/project-mutation';
import { mergeUiDraft } from '../src/core/ui-draft';
import { checkedBrowserResourceSelection, resourceDragSessionType, resourceDropMatches } from '../src/core/resource-session';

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

test('合并后的未保存界面引用参与独立窗删除预检，而界面修改不随资源删除进入正文', () => {
  const before = createProject();
  before.assets.push({ id: 'protected', name: '草稿图片', kind: 'image', path: 'art.png' }, { id: 'unused', name: '闲置图片', kind: 'image', path: 'empty.png' });
  const value = mutateProject(before, draft => { draft.ui.components.push({ id: 'draft-image', name: '草稿图', page: 'say', kind: 'image', text: '', assetId: 'protected', x: 0, y: 0, width: 1, height: 1 }); });
  const working = mergeUiDraft(before, { base: before, value }).project;
  assert.throws(() => checkedContentWindowRemoval(before, working, ['asset:protected']), /引用/);
  const result = mutateProject(before, checkedContentWindowRemoval(before, working, ['asset:unused']));
  assert.ok(result.assets.some(asset => asset.id === 'protected')); assert.ok(!result.assets.some(asset => asset.id === 'unused'));
  assert.equal(result.ui, before.ui); assert.ok(working.ui.components.some(component => component.id === 'draft-image'));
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
