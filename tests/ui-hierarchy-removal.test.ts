import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, effectiveUiComponents, projectSchema, type Project, type UiComponent } from '../src/core/model';
import { blueprintNodeDefaults, connectBlueprintPins } from '../src/core/blueprint';
import { mutateProject } from '../src/core/project-mutation';
import { addUiAnimationTrack, createUiAnimationClip } from '../src/core/ui-animation-clips';
import { hideInheritedUiObject, removeUiObject, removeUiObjects } from '../src/core/ui-hierarchy-edit';
import { createUiEventGraph, ensureUiClickEvent } from '../src/core/ui-logic';
import { restoreHiddenUiObject } from '../src/core/ui-page-media-transfer';
import { addUiObjectPageMedia, insertUiObject } from '../src/core/ui-objects';
import { pageAudioSetting } from '../src/core/ui-page-media';
import { addUiPart } from '../src/core/ui-component-parts';

function panel(id: string, name: string, parentId?: string): UiComponent {
  return { id, name, parentId, kind: 'panel', page: 'main', text: '', x: 0, y: 0, width: .5, height: .4 };
}

function members(project: Project, instanceId?: string) {
  return effectiveUiComponents({ ...project.ui, activeInstanceId: instanceId }).map(component => component.id);
}

test('restoring a hidden music subtree checks descendant schemes and keeps all masks unchanged on failure', () => {
  const project = createProject('恢复隐藏页面音乐'), pageId = 'ui:preferences';
  const container = insertUiObject(project, pageId, undefined, { name: '容器' });
  const inherited = insertUiObject(project, pageId, undefined, { name: '基础音乐', parentId: container.id });
  const music = addUiObjectPageMedia(project, pageId, inherited.id, 'audio');
  project.ui.instances = [{ id: 'parent_scheme', name: '中间方案', components: [] },
    { id: 'child_scheme', name: '派生方案', baseUiId: 'parent_scheme', components: [] }];
  project.ui.activeInstanceId = 'parent_scheme';
  hideInheritedUiObject(project, container.id);
  project.ui.activeInstanceId = 'child_scheme';
  const replacement = insertUiObject(project, pageId, undefined, { name: '派生音乐' });
  const local = { ...structuredClone(music), id: 'local_music', objectId: replacement.id };
  project.ui.instances[1].components.push(local);
  project.ui.activeInstanceId = 'parent_scheme';
  const before = structuredClone(project);
  assert.throws(() => restoreHiddenUiObject(project, container.id), /不能恢复显示.*派生方案.*同一页面只能有一个页面音乐组件/);
  assert.deepEqual(project, before);
  project.ui.instances[1].components = project.ui.instances[1].components.filter(component => component.id !== local.id);
  const restored = mutateProject(project, draft => restoreHiddenUiObject(draft, container.id));
  assert.deepEqual(project.ui.instances[0].hiddenComponentIds, [container.id]);
  assert.deepEqual(restored.ui.instances![0].hiddenComponentIds, []);
  for (const scheme of ['parent_scheme', 'child_scheme']) {
    assert.equal(pageAudioSetting({ ...restored, ui: { ...restored.ui, activeInstanceId: scheme } }, pageId)?.componentId, music.id);
  }
});

test('restoring a legacy template part also rejects media conflicts in its subtree', () => {
  const project = createProject('恢复旧部件下的音乐'), pageId = 'ui:main';
  project.ui.components = [panel('host', '容器'), { ...panel('old_caption', '旧标题', 'host'), kind: 'text', templatePart: 'title' }];
  const inherited = insertUiObject(project, pageId, undefined, { name: '基础音乐', parentId: 'old_caption' });
  const music = addUiObjectPageMedia(project, pageId, inherited.id, 'audio');
  project.ui.instances = [{ id: 'variant', name: '本地方案', components: [] }];
  project.ui.activeInstanceId = 'variant';
  hideInheritedUiObject(project, 'old_caption');
  const replacement = insertUiObject(project, pageId, undefined, { name: '本地音乐' });
  project.ui.instances[0].components.push({ ...structuredClone(music), id: 'local_music', objectId: replacement.id });
  const before = structuredClone(project);
  assert.throws(() => addUiPart(project, pageId, 'host', 'title'), /恢复部件.*同一页面只能有一个页面音乐组件/);
  assert.deepEqual(project, before);
});

test('a sibling reparented only in one variant cannot be erased by deleting the base parent', () => {
  const project = createProject('多方案层级');
  const root = panel('root_a', '菜单'), independent = panel('independent_b', '音量');
  project.ui.components = [root, independent];
  project.ui.instances = [
    { id: 'ordinary', name: '普通布局', components: [panel('ordinary_child', '标题', root.id)] },
    { id: 'compact', name: '紧凑布局', components: [{ ...independent, parentId: root.id, x: .25 }] },
  ];
  const before = structuredClone(project);
  assert.throws(() => removeUiObject(project, root.id), /紧凑布局.*音量.*菜单.*移到.*外/);
  assert.deepEqual(project, before);

  delete project.ui.instances[1].components[0].parentId;
  const removed = mutateProject(project, draft => removeUiObject(draft, root.id));
  const reopened = projectSchema.parse(JSON.parse(JSON.stringify(removed)));
  for (const scheme of [undefined, 'ordinary', 'compact']) assert.deepEqual(members(reopened, scheme), [independent.id]);
  assert.equal(reopened.ui.instances![1].components[0].x, .25);
  assert.deepEqual(members(project, 'ordinary'), [root.id, independent.id, 'ordinary_child']);
});

test('deleting a local subtree checks moved-out descendants even in nested and hidden schemes', () => {
  const project = createProject('局部方案');
  project.ui.components = [panel('separate', '独立按钮')];
  const root = panel('row', '设置行'), child = panel('icon', '图标', root.id);
  project.ui.instances = [
    { id: 'parent_variant', name: '游戏设置', components: [root, child] },
    { id: 'compact', name: '紧凑', baseUiId: 'parent_variant', components: [] },
    { id: 'nested', name: '大字版', baseUiId: 'compact', components: [panel(child.id, '图标')], hiddenComponentIds: [root.id] },
  ];
  project.ui.activeInstanceId = 'parent_variant';
  const previous = structuredClone(project);
  assert.throws(() => removeUiObject(project, root.id), /大字版.*图标.*设置行.*外.*创建副本/);
  assert.deepEqual(project, previous);
});

test('deletion removes local descendants and their hidden markers only in affected schemes', () => {
  const project = createProject('删除后重开');
  project.ui.components = [panel('base_item', '基础文字')];
  const root = panel('local_row', '组合行'), child = panel('local_text', '局部标题', root.id);
  project.ui.instances = [
    { id: 'source', name: '布局一', components: [root] },
    { id: 'hidden', name: '隐藏组', baseUiId: 'source', components: [child], hiddenComponentIds: [root.id, 'base_item'] },
    { id: 'nested', name: '内部设置', baseUiId: 'hidden', components: [panel('decoration', '内部装饰', child.id)] },
    { id: 'other', name: '独立布局', components: [panel('other_text', '特别标题')], hiddenComponentIds: ['base_item'] },
  ];
  project.ui.activeInstanceId = 'source';
  const removed = mutateProject(project, draft => removeUiObject(draft, root.id));
  const reopened = projectSchema.parse(JSON.parse(JSON.stringify(removed)));
  assert.deepEqual(members(reopened), ['base_item']);
  assert.deepEqual(members(reopened, 'source'), ['base_item']);
  assert.deepEqual(reopened.ui.instances![1].hiddenComponentIds, ['base_item']);
  assert.deepEqual(reopened.ui.instances![1].components, []);
  assert.deepEqual(reopened.ui.instances![2].components, []);
  assert.deepEqual(members(reopened, 'other'), ['other_text']);
  assert.deepEqual(removed.ui.instances![3], project.ui.instances[3]);
  assert.deepEqual(members(project, 'source'), ['base_item', root.id]);
  assert.deepEqual(project.ui.instances[1].hiddenComponentIds, [root.id, 'base_item']);
});

test('when both sides of a reparent are selected, deletion uses the same union for either selection order', () => {
  const project = createProject('明确删除全部选项');
  const row = panel('row', '设置行'), sound = panel('sound', '音量'), label = panel('label', '标签', sound.id);
  project.ui.components = [row, sound, label, panel('outside', '保留的控件')];
  project.ui.instances = [{ id: 'small_screen', name: '小屏', components: [{ ...sound, parentId: row.id }] }];
  for (const selection of [[row.id, sound.id], [sound.id, row.id]]) {
    const removed = mutateProject(project, draft => removeUiObjects(draft, selection));
    assert.deepEqual(members(removed, 'small_screen'), ['outside']);
    assert.deepEqual(members(removed), ['outside']);
    assert.deepEqual(members(project, 'small_screen'), [row.id, sound.id, label.id, 'outside']);
  }
});

test('a blocked local deletion also rolls back a selected inherited hide or restoration', () => {
  const project = createProject('整组选区');
  const global = panel('global', '旁白'), overridden = panel('overridden', '旧布局'), row = panel('row', '背景行');
  project.ui.components = [global, overridden];
  project.ui.instances = [
    { id: 'source', name: '布局', components: [row, { ...overridden, name: '本地布局' }] },
    { id: 'child', name: '竖屏', baseUiId: 'source', components: [{ ...global, parentId: row.id }] },
  ];
  project.ui.activeInstanceId = 'source';
  const previous = structuredClone(project);
  assert.throws(() => removeUiObjects(project, [global.id, overridden.id, row.id]), /竖屏.*旁白.*背景行/);
  assert.deepEqual(project, previous);
});

test('deletion removes the button’s own actions and tracks but preserves a shared action, graph and named clip', () => {
  const project = createProject('删除按钮行为');
  const removedButton: UiComponent = { ...panel('first', '旧按钮'), kind: 'button' };
  const keptButton: UiComponent = { ...panel('second', '保留按钮'), kind: 'button' };
  project.ui.components = [removedButton, keptButton];
  const graph = createUiEventGraph(project, 'ui:main', '菜单');
  const removedEvent = ensureUiClickEvent(project, graph, removedButton.id, 'ui:main');
  const keptEvent = ensureUiClickEvent(project, graph, keptButton.id, 'ui:main');
  const privateAction = blueprintNodeDefaults('setUiProperty');
  privateAction.properties = { componentId: removedButton.id, property: 'visible', value: false };
  const shared = blueprintNodeDefaults('delay');
  graph.nodes.push(privateAction, shared);
  assert.equal(connectBlueprintPins(graph, removedEvent.id, 'exec', privateAction.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(graph, privateAction.id, 'exec_out', shared.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(graph, keptEvent.id, 'exec', shared.id, 'exec_in'), undefined);
  const clip = createUiAnimationClip(project, 'ui:main');
  addUiAnimationTrack(clip, removedButton, 'opacity');
  const keptTrack = addUiAnimationTrack(clip, keptButton, 'x');
  const removed = mutateProject(project, draft => removeUiObject(draft, removedButton.id));
  const saved = projectSchema.parse(JSON.parse(JSON.stringify(removed)));
  const retainedGraph = saved.blueprints.find(item => item.id === graph.id)!;
  assert.deepEqual(retainedGraph.nodes.map(node => node.id), [graph.nodes[0].id, keptEvent.id, shared.id]);
  assert.deepEqual(retainedGraph.links.map(link => [link.fromNodeId, link.toNodeId]), [[keptEvent.id, shared.id]]);
  assert.deepEqual(saved.ui.animations!.find(item => item.id === clip.id)!.tracks, [keptTrack]);
  assert.equal(graph.links.length, 3);
  assert.equal(clip.tracks.length, 2);
});

test('a surviving blueprint that targets the removed object blocks deletion without removing its event or track', () => {
  const project = createProject('外部动作');
  const target: UiComponent = { ...panel('target', '音效按钮'), kind: 'button' };
  project.ui.components = [target];
  const graph = createUiEventGraph(project, 'ui:main', '菜单');
  ensureUiClickEvent(project, graph, target.id, 'ui:main');
  const external = blueprintNodeDefaults('setUiProperty');
  external.name = '隐藏音效按钮';
  external.properties = { componentId: target.id, property: 'visible', value: false };
  graph.nodes.push(external);
  assert.equal(connectBlueprintPins(graph, graph.nodes[0].id, 'exec', external.id, 'exec_in'), undefined);
  addUiAnimationTrack(createUiAnimationClip(project, 'ui:main'), target, 'opacity');
  const previous = structuredClone(project);
  assert.throws(() => removeUiObject(project, target.id), /菜单.*隐藏音效按钮.*仍引用.*音效按钮/);
  assert.deepEqual(project, previous);
});
