import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintNodeValuePins } from '../src/core/blueprint';
import { createProject, projectSchema, type BlueprintGraph, type Project, type UiAnimationClip, type UiComponent } from '../src/core/model';
import { addUiAnimationTrack, createUiAnimationClip } from '../src/core/ui-animation-clips';
import { captureUiSelection, pasteUiSelection } from '../src/core/ui-component-clipboard';
import { uiPageComponents } from '../src/core/ui-logic';
import { projectUiObjectComponents } from '../src/core/ui-object-projection';
import { createUiPrefab, detachUiPrefabInstance, instantiateUiPrefab } from '../src/core/ui-prefab';
import { planUiPrefabUpdate, restoreUiPrefabField, setUiPrefabExposedField, uiPrefabExposedFieldProblem, updateUiPrefabFromInstance, updateUiPrefabInstance } from '../src/core/ui-prefab-update';
import { buildExtension, draftExtension, type ExtensionSelection } from '../src/core/extension-authoring';
import { packageContents } from '../src/core/extension-package';
import { adopt, expectCandidate, install } from './helpers/extension-packages';

const sharedRect = { x: 0, y: 0, width: 1, height: 1 };

function objectFixture({ standard = false, logic = true } = {}) {
  const project = createProject('对象复制'), page: UiComponent['page'] = standard ? 'main' : 'custom';
  const pageId = standard ? 'ui:main' : 'source', targetId = standard ? 'ui:preferences' : 'target';
  const root: UiComponent = { id: 'card_object', kind: 'panel', objectRoot: true, page, name: '卡片', text: '', x: .2, y: .15, width: .4, height: .3 };
  const child: UiComponent = { id: 'child_object', kind: 'panel', objectRoot: true, parentId: root.id, page, name: '子对象', text: '', x: .1, y: .2, width: .5, height: .4 };
  const icon: UiComponent = { ...sharedRect, id: 'card_icon', kind: 'image', objectId: root.id, page, name: '图标', text: '', assetId: 'icon_asset' };
  const button: UiComponent = { ...sharedRect, id: 'card_button', kind: 'button', objectId: root.id, page, name: '确认按钮', text: '确认' };
  const label: UiComponent = { ...sharedRect, id: 'card_label', kind: 'text', objectId: root.id, page, name: '卡片标题', text: '原标题' };
  const title: UiComponent = { ...sharedRect, id: 'child_title', kind: 'text', objectId: child.id, page, name: '子标题', text: '子对象文字', style: { fontSize: 24 } };
  const outside: UiComponent = { id: 'outside_label', kind: 'text', page, name: '其他对象', text: '保留', x: .8, y: .8, width: .1, height: .1 };
  const components = [root, icon, button, label, child, title, outside];
  project.schemaVersion = 13;
  project.assets = [{ id: 'icon_asset', kind: 'image', name: '图标素材', path: 'icon.png' }];
  if (standard) {
    project.ui.components = components;
    project.ui.pages = { main: { layout: 'custom' }, preferences: { layout: 'custom' } };
  } else project.ui.customPages = [
    { id: pageId, name: '来源', modal: true, components },
    { id: targetId, name: '目标', modal: true, components: [] },
  ];
  let graph: BlueprintGraph | undefined, clip: UiAnimationClip | undefined;
  if (logic) {
    graph = createBlueprintGraph('ui', '对象点击'); graph.uiPageId = pageId;
    if (standard) graph.uiInstanceId = 'base';
    const click = blueprintNodeDefaults('eventClick'), write = blueprintNodeDefaults('setUiProperty');
    click.properties.componentId = button.id;
    if (standard) click.properties.uiInstanceId = 'base';
    write.properties = { componentId: label.id, property: 'text', value: standard ? '点击后的标题' : root.id };
    graph.nodes = [click, write]; graph.links = [];
    assert.equal(connectBlueprintPins(graph, click.id, 'exec', write.id, 'exec_in'), undefined);
    project.blueprints = [graph];
    synchronizeBlueprintNodeValuePins(project, graph, write);
    clip = createUiAnimationClip(project, pageId); addUiAnimationTrack(clip, title, 'opacity');
  }
  return { project, pageId, targetId, root, child, icon, button, label, title, outside, graph, clip };
}

function assertObjectOwners(components: readonly UiComponent[]) {
  const byId = new Map(components.map(component => [component.id, component]));
  for (const component of components) if (component.objectId) {
    assert.equal(byId.get(component.objectId)?.objectRoot, true);
    assert.equal(byId.get(component.objectId)?.page, component.page);
    assert.equal(component.parentId, undefined);
    assert.equal(component.layout, undefined);
    assert.deepEqual({ x: component.x, y: component.y, width: component.width, height: component.height }, sharedRect);
  }
}

function prefabFixture(logic = true) {
  const fixture = objectFixture({ standard: true, logic });
  const prefab = createUiPrefab(fixture.project, fixture.pageId, [fixture.button.id], '对象卡片');
  const first = instantiateUiPrefab(fixture.project, prefab.id, fixture.pageId, {});
  const second = instantiateUiPrefab(fixture.project, prefab.id, fixture.pageId, {});
  return { ...fixture, prefab, first, second };
}

function instanceFor(project: Project, rootId: string) {
  return project.ui.prefabInstances!.find(instance => instance.rootId === rootId)!;
}

test('selecting an attachment copies its whole object with authored layout and independent event and animation references', () => {
  const { project, pageId, root, child, icon, button, label, title, graph, clip } = objectFixture();
  const original = structuredClone(project), peers = uiPageComponents(project, pageId);
  assert.equal(projectUiObjectComponents(peers).find(component => component.id === icon.id)?.parentId, button.id);
  const captured = captureUiSelection(project, pageId, [icon.id, button.id]);
  assert.deepEqual(captured.roots, [root.id]);
  assert.deepEqual(new Set(captured.components.map(component => component.id)), new Set([root.id, child.id, icon.id, button.id, label.id, title.id]));
  assertObjectOwners(captured.components); assert.deepEqual(project, original);
  const [copyId] = pasteUiSelection(project, captured, pageId), components = uiPageComponents(project, pageId);
  const childCopy = components.find(component => component.parentId === copyId)!;
  const iconCopy = components.find(component => component.objectId === copyId && component.kind === 'image')!;
  const buttonCopy = components.find(component => component.objectId === copyId && component.kind === 'button')!;
  const labelCopy = components.find(component => component.objectId === copyId && component.kind === 'text')!;
  const titleCopy = components.find(component => component.objectId === childCopy.id)!;
  assert.notEqual(copyId, root.id); assert.notEqual(childCopy.id, child.id); assert.notEqual(iconCopy.id, icon.id);
  assert.equal(iconCopy.assetId, icon.assetId); assert.equal(components.find(component => component.id === copyId)!.x, root.x + .02);
  assert.equal(childCopy.x, child.x); assertObjectOwners(components);
  const event = project.blueprints.find(candidate => candidate.id === graph!.id)!;
  const copiedClick = event.nodes.find(node => node.type === 'eventClick' && node.properties.componentId === buttonCopy.id)!;
  const copiedWrite = event.nodes.find(node => node.id === event.links.find(link => link.fromNodeId === copiedClick.id)!.toNodeId)!;
  assert.equal(copiedWrite.properties.componentId, labelCopy.id); assert.equal(copiedWrite.properties.value, root.id);
  const copiedClip = project.ui.animations!.find(animation => animation.id !== clip!.id)!;
  assert.equal(copiedClip.tracks[0].componentId, titleCopy.id);
  assertObjectOwners(projectSchema.parse(JSON.parse(JSON.stringify(project))).ui.customPages[0].components);
});

test('cross-page cut from an attachment moves its owner, nested objects and references without changing identities', () => {
  const { project, pageId, targetId, root, button, title, outside, clip } = objectFixture();
  const captured = captureUiSelection(project, pageId, [button.id], { cut: true });
  const ids = new Set(captured.components.map(component => component.id));
  assert.deepEqual(pasteUiSelection(project, captured, targetId), [root.id]);
  assert.deepEqual(uiPageComponents(project, pageId).map(component => component.id), [outside.id]);
  const moved = uiPageComponents(project, targetId);
  assert.deepEqual(new Set(moved.map(component => component.id)), ids); assertObjectOwners(moved);
  assert.equal(project.ui.animations!.find(animation => animation.id === clip!.id)!.pageId, targetId);
  assert.equal(project.ui.animations![0].tracks[0].componentId, title.id);
  assert.ok(project.blueprints.some(graph => graph.uiPageId === targetId && graph.nodes.some(node => node.properties.componentId === button.id)));
  projectSchema.parse(project);
});

test('missing owners and projected attachment layouts reject paste before changing the project', () => {
  const { project, pageId, icon } = objectFixture({ logic: false });
  const captured = captureUiSelection(project, pageId, [icon.id]), before = structuredClone(project);
  const incomplete = { ...captured, roots: [icon.id], components: [structuredClone(icon)] };
  assert.throws(() => pasteUiSelection(project, incomplete, pageId), /所属对象.*一起复制/);
  assert.deepEqual(project, before);
  const projected = { ...captured, components: projectUiObjectComponents(captured.components) };
  assert.throws(() => pasteUiSelection(project, projected, pageId), /组件布局数据.*重新复制/);
  assert.deepEqual(project, before);
});

test('another UI scheme attachment prevents a cross-page cut of its owner', () => {
  const { project, pageId, targetId, root, icon } = objectFixture({ standard: true, logic: false });
  project.ui.instances = [{ id: 'other_scheme', name: '另一个方案', components: [{ ...icon, id: 'other_attachment', kind: 'text', assetId: undefined, text: '方案标题' }] }];
  const before = structuredClone(project), captured = captureUiSelection(project, pageId, [root.id], { cut: true });
  assert.throws(() => pasteUiSelection(project, captured, targetId), /其他界面方案/);
  assert.deepEqual(project, before);
});

test('object prefabs materialize two independent instances and copying an attachment retains complete instance metadata', () => {
  const { project, prefab, pageId, first, second } = prefabFixture();
  const one = instanceFor(project, first), two = instanceFor(project, second);
  assert.equal(project.schemaVersion, 13); assertObjectOwners(prefab.components);
  assert.ok(Object.values(one.ids).every(id => !Object.values(two.ids).includes(id)));
  const button = prefab.components.find(component => component.kind === 'button')!;
  const label = prefab.components.find(component => component.kind === 'text' && component.objectId === prefab.rootId)!;
  const copied = captureUiSelection(project, pageId, [one.ids[button.id]]);
  const [copyId] = pasteUiSelection(project, copied, pageId), copy = instanceFor(project, copyId);
  assert.notEqual(copy.id, one.id); assert.equal(copy.prefabId, prefab.id);
  assert.ok(Object.values(copy.ids).every(id => !Object.values(one.ids).includes(id) && !Object.values(two.ids).includes(id)));
  assert.equal(uiPageComponents(project, pageId).find(component => component.id === copy.ids[label.id])!.objectId, copyId);
  assert.equal(copy.baseline.components.find(component => component.id === label.id)!.objectId, prefab.rootId);
  const event = project.blueprints.find(graph => graph.id === copy.ids[prefab.graphs[0].id])!;
  assert.equal(event.nodes.find(node => node.type === 'eventClick')!.properties.componentId, copy.ids[button.id]);
  assert.equal(event.nodes.find(node => node.type === 'setUiProperty')!.properties.componentId, copy.ids[label.id]);
  assertObjectOwners(uiPageComponents(project, pageId)); projectSchema.parse(project);
});

test('source updates add attachments to their mapped owner and retain the other instance and local text', () => {
  const { project, prefab, pageId, first, second } = prefabFixture(false);
  const instance = instanceFor(project, first), other = structuredClone(instanceFor(project, second));
  const child = prefab.components.find(component => component.objectRoot && component.id !== prefab.rootId)!;
  const title = prefab.components.find(component => component.objectId === child.id)!;
  project.ui.components.find(component => component.id === instance.ids[title.id])!.text = '本地文字';
  prefab.components.push({ ...sharedRect, id: 'new_attachment', kind: 'image', objectId: child.id, page: 'main', text: '', assetId: 'icon_asset' });
  prefab.revision++;
  updateUiPrefabInstance(project, instance.id);
  const updated = instanceFor(project, first), attached = project.ui.components.find(component => component.id === updated.ids.new_attachment)!;
  assert.equal(attached.objectId, updated.ids[child.id]); assert.equal(attached.parentId, undefined);
  assert.equal(updated.baseline.components.find(component => component.id === 'new_attachment')!.objectId, child.id);
  assert.equal(project.ui.components.find(component => component.id === updated.ids[title.id])!.text, '本地文字');
  assert.deepEqual(instanceFor(project, second), other);
  assertObjectOwners(uiPageComponents(project, pageId)); projectSchema.parse(project);
});

function legacyOwnershipFixture(exposeTitle = false) {
  const project = createProject('旧预制体');
  const root: UiComponent = { id: 'legacy_root', kind: 'panel', page: 'main', text: '', x: .1, y: .2, width: .5, height: .3 };
  const title: UiComponent = { id: 'legacy_title', kind: 'text', parentId: root.id, page: 'main', text: '旧文字', x: .1, y: .1, width: .8, height: .4 };
  project.ui.components = [root, title];
  const prefab = createUiPrefab(project, 'ui:main', [root.id], '旧卡片'), titleId = prefab.components.find(component => component.kind === 'text')!.id;
  if (exposeTitle) setUiPrefabExposedField(project, prefab.id, titleId, 'text', '标题');
  const owner = prefab.components.find(component => component.id === prefab.rootId)!, attachment = prefab.components.find(component => component.id === titleId)!;
  const rootId = instantiateUiPrefab(project, prefab.id, 'ui:main', {}), instance = instanceFor(project, rootId);
  const localOwner = project.ui.components.find(component => component.id === rootId)!;
  const localTitle = project.ui.components.find(component => component.id === instance.ids[attachment.id])!;
  return { project, prefab, instance, rootId, owner, attachment, localOwner, localTitle };
}

test('upgrading a legacy prefab to object attachments upgrades the receiving project format', () => {
  const { project, prefab, instance, rootId, owner, attachment, localOwner, localTitle } = legacyOwnershipFixture();
  assert.equal(project.schemaVersion, 11);
  localOwner.x = .37; localTitle.text = '本地标题'; localTitle.style = { fontSize: 29 };
  owner.objectRoot = true; Object.assign(attachment, sharedRect, { objectId: owner.id, parentId: undefined }); prefab.revision++;
  updateUiPrefabInstance(project, instance.id);
  assert.equal(project.schemaVersion, 13);
  const next = instanceFor(project, rootId);
  assert.equal(project.ui.components.find(component => component.id === next.ids[attachment.id])!.objectId, rootId);
  const title = project.ui.components.find(component => component.id === localTitle.id)!;
  assert.equal(title.text, '本地标题'); assert.equal(title.style?.fontSize, 29);
  assert.equal(project.ui.components.find(component => component.id === rootId)!.x, .37);
  assert.equal(new Set(project.ui.components.map(component => component.id)).size, project.ui.components.length);
  assertObjectOwners(project.ui.components); projectSchema.parse(project);
});

test('a retained object identity sends local text or surface styles to the new function component, independently of layout', () => {
  for (const kind of ['panel', 'text'] as const) {
    const { project, prefab, instance, owner, attachment, localOwner, localTitle } = legacyOwnershipFixture();
    const source = kind === 'panel' ? owner : attachment, local = kind === 'panel' ? localOwner : localTitle;
    prefab.components.push({ id: 'new_content', kind, objectId: source.id, page: 'main', name: '新版内容', text: '来源文字', ...sharedRect, style: { background: '#334455', fontSize: 21 } });
    Object.assign(source, { kind: 'panel', objectRoot: true, text: '' });
    Object.assign(local, { x: .46, width: .61, name: '作者名称', style: { opacity: .65, ...(kind === 'panel' ? { background: '#885511' } : { fontSize: 32 }) } });
    if (kind === 'text') local.text = '自定义标题';
    prefab.revision++;
    updateUiPrefabInstance(project, instance.id);
    const updated = instanceFor(project, instance.rootId), object = project.ui.components.find(component => component.id === local.id)!;
    const content = project.ui.components.find(component => component.id === updated.ids.new_content)!;
    assert.equal(object.objectRoot, true); assert.equal(object.name, '作者名称'); assert.equal(object.x, .46); assert.equal(object.width, .61);
    assert.deepEqual(object.style, { opacity: .65 }); assert.equal(object.text, ''); assert.equal(content.objectId, local.id); assert.equal(content.name, '新版内容');
    if (kind === 'text') { assert.equal(content.text, '自定义标题'); assert.equal(content.style?.fontSize, 32); }
    else { assert.equal(content.style?.background, '#885511'); restoreUiPrefabField(project, updated.id, content.id, 'style.background'); assert.equal(content.style?.background, '#334455'); }
    assertObjectOwners(project.ui.components); projectSchema.parse(project);
  }
});

test('merging a legacy child with its existing parent refuses independent layout overrides, while explicit reset keeps the root placement', () => {
  const { project, prefab, instance, owner, attachment, localOwner, localTitle } = legacyOwnershipFixture();
  localOwner.x = .63; localTitle.y = .77; localTitle.text = '本地标题';
  owner.objectRoot = true; Object.assign(attachment, sharedRect, { objectId: owner.id, parentId: undefined }); prefab.revision++;
  const before = structuredClone(project);
  assert.throws(() => updateUiPrefabInstance(project, instance.id), /独立布局.*y.*共用布局.*原实例没有被修改/);
  assert.deepEqual(project, before);
  updateUiPrefabInstance(project, instance.id, undefined, true);
  assert.equal(project.ui.components.find(component => component.id === localOwner.id)?.x, .63);
  const title = project.ui.components.find(component => component.id === localTitle.id)!;
  assert.equal(title.text, '旧文字'); assert.equal(title.y, 0); assert.equal(title.objectId, localOwner.id); projectSchema.parse(project);
});

test('missing or ambiguous new receivers and external controller wires never silently retarget a retained root', () => {
  const { project, prefab, instance, owner, localOwner } = legacyOwnershipFixture();
  owner.objectRoot = true; prefab.revision++; localOwner.style = { background: '#224466' };
  const reject = (message: RegExp) => {
    const snapshot = structuredClone(project), plan = planUiPrefabUpdate(project, instance.id);
    assert.equal(plan.candidate, undefined); assert.match(plan.problems.join('\n'), message); assert.deepEqual(project, snapshot);
  };
  reject(/style.background.*没有对应的功能组件.*原实例没有被修改/);
  const surface: UiComponent = { ...sharedRect, id: 'surface_one', kind: 'panel', page: 'main', text: '', objectId: owner.id };
  prefab.components.push(surface, { ...surface, id: 'surface_two' });
  reject(/没有唯一对应的新增同类组件.*原实例没有被修改/);
  prefab.components.pop();
  project.schemaVersion = 14;
  project.variables.push({ id: 'visibility', name: '是否显示', type: 'boolean', initial: true, persistent: false });
  project.ui.components.push({ ...sharedRect, id: 'elsewhere', page: 'main', kind: 'panel', text: '', objectRoot: true,
    controller: { version: 1, routes: [{ kind: 'display', parameterId: 'visibility', property: 'visible', targetId: localOwner.id }] } });
  reject(/外部仍引用.*controller.routes.*原实例没有被修改/);
});

test('a retained identity cannot silently apply local content to a different receiver than its published field', () => {
  const { project, prefab, instance, owner, attachment, localTitle } = legacyOwnershipFixture(true);
  const member: UiComponent = { ...sharedRect, id: 'original_caption', page: 'main', kind: 'text', text: '新版正文', objectId: attachment.id };
  const replacement: UiComponent = { ...sharedRect, id: 'sidebar_caption', page: 'main', kind: 'text', text: '新版标题', parentId: owner.id };
  Object.assign(attachment, { kind: 'panel', objectRoot: true, text: '' }); prefab.components.push(member, replacement);
  prefab.exposed[0].componentId = replacement.id; prefab.revision++; localTitle.text = '本地改稿';
  const snapshot = structuredClone(project);
  assert.throws(() => updateUiPrefabInstance(project, instance.id), /公开字段“标题”.*转交其他组件.*原实例没有被修改/);
  assert.deepEqual(project, snapshot);
  updateUiPrefabInstance(project, instance.id, undefined, true);
  const updated = instanceFor(project, instance.rootId);
  assert.equal(project.ui.components.find(component => component.id === updated.ids[member.id])?.text, '新版正文');
  assert.equal(project.ui.components.find(component => component.id === updated.ids[updated.baseline.exposed[0].componentId])?.text, '新版标题');
});

test('a local attachment ownership override blocks a source update that removes its object', () => {
  const { project, prefab, first } = prefabFixture(false), instance = instanceFor(project, first);
  const child = prefab.components.find(component => component.objectRoot && component.id !== prefab.rootId)!;
  const icon = prefab.components.find(component => component.kind === 'image')!;
  project.ui.components.find(component => component.id === instance.ids[icon.id])!.objectId = instance.ids[child.id];
  prefab.components = prefab.components.filter(component => component.id !== child.id && component.objectId !== child.id); prefab.revision++;
  const before = structuredClone(project), plan = planUiPrefabUpdate(project, instance.id);
  assert.equal(plan.candidate, undefined); assert.match(plan.problems.join('\n'), /组件.*仍属于来源将移除的对象/);
  assert.throws(() => updateUiPrefabInstance(project, instance.id), /组件.*仍属于来源将移除的对象/);
  assert.deepEqual(project, before);
});

test('writing back an added attachment records its existing identity and does not duplicate it on a later update', () => {
  const { project, prefab, first, second } = prefabFixture(false), instance = instanceFor(project, first);
  const baselineRevision = instance.baseline.revision;
  const child = prefab.components.find(component => component.objectRoot && component.id !== prefab.rootId)!;
  const added: UiComponent = { ...sharedRect, id: 'added_local_image', kind: 'image', objectId: instance.ids[child.id], page: 'main', name: '新增图标', text: '', assetId: 'icon_asset' };
  project.ui.components.push(added);
  updateUiPrefabFromInstance(project, instance.id);
  const template = prefab.components.find(component => component.name === added.name)!;
  const written = instanceFor(project, first);
  assert.equal(written.ids[template.id], added.id); assert.equal(template.objectId, child.id);
  assert.equal(written.baseline.revision, baselineRevision); assertObjectOwners(written.baseline.components);
  updateUiPrefabInstance(project, written.id); updateUiPrefabInstance(project, instanceFor(project, second).id);
  const sibling = instanceFor(project, second);
  assert.equal(project.ui.components.filter(component => component.name === added.name && component.objectId === instanceFor(project, first).ids[child.id]).length, 1);
  assert.notEqual(sibling.ids[template.id], added.id);
  assert.equal(project.ui.components.find(component => component.id === sibling.ids[template.id])!.objectId, sibling.ids[child.id]);
  projectSchema.parse(project);
});

test('writing back extends new member identity while retaining the original local field baseline', () => {
  const { project, prefab, first, second } = prefabFixture(false), instance = instanceFor(project, first);
  const title = prefab.components.find(component => component.kind === 'text')!;
  const original = structuredClone(instance.baseline), localId = instance.ids[title.id];
  project.ui.components.find(component => component.id === localId)!.text = '实例覆盖 B';
  updateUiPrefabFromInstance(project, instance.id);
  assert.equal(prefab.components.find(component => component.id === title.id)!.text, '实例覆盖 B');
  assert.deepEqual(instanceFor(project, first).baseline, original);
  prefab.components.find(component => component.id === title.id)!.text = '来源更新 C';
  prefab.revision++;
  updateUiPrefabInstance(project, instance.id);
  updateUiPrefabInstance(project, instanceFor(project, second).id);
  assert.equal(project.ui.components.find(component => component.id === localId)!.text, '实例覆盖 B');
  assert.equal(project.ui.components.find(component => component.id === instanceFor(project, second).ids[title.id])!.text, '来源更新 C');
});

test('writing back a moved attachment rejects the capture without deleting source members', () => {
  const { project, first, second } = prefabFixture(false), instance = instanceFor(project, first);
  const attachment = instance.baseline.components.find(component => component.objectId)!;
  project.ui.components.find(component => component.id === instance.ids[attachment.id])!.objectId = second;
  const before = structuredClone(project);
  assert.throws(() => updateUiPrefabFromInstance(project, instance.id), /隐藏或移出根对象/);
  assert.deepEqual(project, before);
});

test('writing back an inherited hidden attachment rejects the capture atomically', () => {
  const { project, prefab } = prefabFixture(false);
  project.ui.instances = [{ id: 'derived', name: '派生方案', components: [] }];
  project.ui.activeInstanceId = 'derived';
  const rootId = instantiateUiPrefab(project, prefab.id, 'ui:main', {}), instance = instanceFor(project, rootId);
  const attachment = instance.baseline.components.find(component => component.objectId)!;
  const hiddenId = instance.ids[attachment.id], local = project.ui.instances[0].components;
  project.ui.components.push(...local);
  project.ui.instances[0].components = [];
  project.ui.instances[0].hiddenComponentIds = [hiddenId];
  projectSchema.parse(project);
  const before = structuredClone(project);
  assert.throws(() => updateUiPrefabFromInstance(project, instance.id), /隐藏或移出根对象/);
  assert.deepEqual(project, before);
});

test('prefab exposed fields follow object and attachment editing surfaces', () => {
  const { project, prefab } = prefabFixture(false);
  const root = prefab.components.find(component => component.id === prefab.rootId)!;
  const attachment = prefab.components.find(component => component.objectId)!;
  for (const path of ['x', 'y', 'width', 'height', 'layout.scaleX', 'layer']) assert.match(uiPrefabExposedFieldProblem(attachment, path)!, /所属对象/);
  for (const path of ['text', 'assetId', 'style.background', 'style.fontSize']) assert.match(uiPrefabExposedFieldProblem(root, path)!, /对应组件/);
  assert.equal(uiPrefabExposedFieldProblem(root, 'width'), undefined);
  assert.equal(uiPrefabExposedFieldProblem(root, 'style.opacity'), undefined);
  assert.equal(uiPrefabExposedFieldProblem(attachment, 'assetId'), undefined);
  const before = structuredClone(project);
  assert.throws(() => setUiPrefabExposedField(project, prefab.id, attachment.id, 'width', '错误宽度'), /所属对象/);
  assert.deepEqual(project, before);
});

test('detaching a prefab preserves authored object ownership and field restore cannot change that ownership', () => {
  const { project, first } = prefabFixture(false), instance = instanceFor(project, first);
  const attachment = instance.baseline.components.find(component => component.objectId)!;
  const before = structuredClone(project);
  assert.throws(() => restoreUiPrefabField(project, instance.id, instance.ids[attachment.id], 'objectId'), /所属对象/);
  assert.deepEqual(project, before);
  const components = structuredClone(project.ui.components);
  detachUiPrefabInstance(project, instance.id);
  assert.deepEqual(project.ui.components, components); assertObjectOwners(project.ui.components); projectSchema.parse(project);
});

for (const includePage of [false, true]) test(`format 13 ${includePage ? 'page with live prefab' : 'prefab-only'} packages preserve attachment and blueprint references across projects`, () => {
  const { project, prefab, first } = prefabFixture();
  const selection: ExtensionSelection = { pages: includePage ? ['main'] : [], blueprints: [], prefabs: [prefab.id] };
  const metadata = { id: includePage ? 'test.object-page' : 'test.object-prefab', name: '对象包', version: '1.0.0', author: '测试作者', license: '测试许可' };
  const draft = draftExtension(project, selection, metadata); assert.deepEqual(draft.problems, []);
  const built = buildExtension(project, selection, metadata, { 'icon.png': 'a'.repeat(64) });
  assert.deepEqual(built.problems, []); assert.equal(built.project!.schemaVersion, 13);
  const source = { project: projectSchema.parse(JSON.parse(JSON.stringify(built.project!))), manifest: { ...built.manifest!, project: 'b'.repeat(64) } };
  const contents = packageContents(source); assert.deepEqual(contents.problems, []);
  const recipient = createProject('接收作品'), installed = expectCandidate(install(recipient, source));
  assert.equal(installed.schemaVersion, 13);
  const imported = installed.ui.prefabs![0]; assert.notEqual(imported.id, prefab.id); assertObjectOwners(imported.components);
  const applied = includePage ? adopt(installed, metadata.id, 'page_main') : installed;
  if (includePage) {
    assertObjectOwners(uiPageComponents(applied, 'ui:main'));
    const live = applied.ui.prefabInstances!.find(instance => instance.prefabId === imported.id)!;
    assert.notEqual(live.rootId, first); assertObjectOwners(live.baseline.components);
    for (const component of live.baseline.components) if (component.objectId) {
      assert.equal(uiPageComponents(applied, 'ui:main').find(candidate => candidate.id === live.ids[component.id])!.objectId, live.ids[component.objectId]);
    }
  }
  const rootId = instantiateUiPrefab(applied, imported.id, 'ui:main', {}), instance = instanceFor(applied, rootId);
  const button = imported.components.find(component => component.kind === 'button')!;
  const graph = applied.blueprints.find(candidate => candidate.id === instance.ids[imported.graphs[0].id])!;
  assert.equal(graph.nodes.find(node => node.type === 'eventClick')!.properties.componentId, instance.ids[button.id]);
  const clip = applied.ui.animations!.find(animation => animation.id === instance.ids[imported.animations[0].id])!;
  assert.equal(clip.tracks[0].componentId, instance.ids[imported.animations[0].tracks[0].componentId]);
  assertObjectOwners(uiPageComponents(applied, 'ui:main')); projectSchema.parse(applied);
});

test('legacy clipboard transfers retain ordinary parent hierarchy and do not add object metadata', () => {
  const project = createProject('旧控件复制'), version = project.schemaVersion;
  const root: UiComponent = { id: 'ordinary_root', kind: 'panel', page: 'custom', text: '', x: .1, y: .1, width: .5, height: .3 };
  const title: UiComponent = { id: 'ordinary_title', kind: 'text', parentId: root.id, page: 'custom', text: '标题', x: .1, y: .2, width: .8, height: .5 };
  project.ui.customPages = [{ id: 'legacy_page', name: '旧页面', modal: true, components: [root, title] }];
  const [rootId] = pasteUiSelection(project, captureUiSelection(project, 'legacy_page', [root.id]), 'legacy_page');
  const copied = uiPageComponents(project, 'legacy_page').find(component => component.id !== title.id && component.parentId === rootId)!;
  assert.equal(copied.x, title.x); assert.equal(copied.width, title.width);
  assert.equal(copied.objectId, undefined); assert.equal(uiPageComponents(project, 'legacy_page').find(component => component.id === rootId)!.objectRoot, undefined);
  assert.equal(project.schemaVersion, version); projectSchema.parse(project);
});
