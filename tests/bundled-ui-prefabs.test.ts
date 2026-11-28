import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { bundledUiEditions } from '../scripts/lib/bundled-ui-editions';
import { migrateBundledUiObjects } from '../scripts/lib/bundled-ui-objects';
import { templateFixtureDirectory } from '../scripts/lib/retired-template-fixtures';
import { wayfarerKitMetadata, wayfarerKitProject, wayfarerKitSelection } from '../scripts/lib/wayfarer-kit';
import { buildExtension } from '../src/core/extension-authoring';
import { planExtension, type ExtensionSource } from '../src/core/extensions';
import { createProject, projectSchema, uiPrefabInternalIds, type Project, type UiComponent, type UiPrefab, type UiPrefabInstance } from '../src/core/model';
import { instantiateUiPrefab, uiPrefabPage } from '../src/core/ui-prefab';
import { planUiPrefabUpdate, setUiPrefabInstanceField, uiPrefabOverrides, updateUiPrefabInstance } from '../src/core/ui-prefab-update';
import { bundledSource, expectCandidate, sha256 } from './helpers/extension-packages';

function shippedTemplate(id: string) {
  const directory = templateFixtureDirectory(fileURLToPath(new URL('..', import.meta.url)), id);
  return projectSchema.parse(JSON.parse(readFileSync(path.join(directory, 'project.vns.json'), 'utf8')));
}

function placedPart(project: Project, instance: UiPrefabInstance, fieldId: string) {
  const field = instance.baseline.exposed.find(item => item.id === fieldId);
  assert.ok(field, `公开字段 ${fieldId} 必须保留`);
  const part = uiPrefabPage(project, instance.pageId).components.find(component => component.id === instance.ids[field.componentId]);
  assert.ok(part, `${instance.id} 未接到 ${field.name}`);
  return part;
}

function checkCatalog(project: Project) {
  const targets = new Set<string>();
  for (const definition of project.ui.prefabs ?? []) {
    assert.ok(definition.components.find(component => component.id === definition.rootId)?.objectRoot, '来源必须以对象为根');
    assert.deepEqual(definition.components.filter(component => !component.objectRoot && !component.objectId), []);
    for (const instance of project.ui.prefabInstances?.filter(item => item.prefabId === definition.id) ?? []) {
      const local = uiPrefabPage(project, instance.pageId).components;
      assert.equal(instance.baseline.rootId, definition.rootId);
      assert.equal(instance.rootId, instance.ids[instance.baseline.rootId]);
      assert.deepEqual(instance.baseline.exposed, definition.exposed);
      assert.deepEqual(Object.keys(instance.ids).sort(), uiPrefabInternalIds(instance.baseline).sort());
      for (const id of Object.values(instance.ids)) { assert.ok(!targets.has(id), '不同实例不能共用成员'); targets.add(id); }
      for (const component of instance.baseline.components) {
        const placed = local.find(item => item.id === instance.ids[component.id]);
        assert.ok(placed, `页面缺少 ${component.name} 的实例成员`);
        assert.equal(placed.objectId, component.objectId && instance.ids[component.objectId]);
        assert.equal(placed.parentId, component.parentId && instance.ids[component.parentId]);
        assert.equal(placed.objectRoot, component.objectRoot);
      }
    }
  }
}

for (const [template, packageId, prefabId, instanceCount] of [
  ['studio-wayfarer', 'studio.wayfarer-kit', 'wayfarer_volume_row', 2],
  ['studio-martial-growth', 'studio.martial-growth', 'martial_attribute_card', 3],
] as const) test(`${template} 的模板、扩展、实例基准和公开字段是同一份组件合同`, () => {
  const sample = shippedTemplate(template), extension = bundledSource(packageId);
  const fromTemplate = sample.ui.prefabs?.find(item => item.id === prefabId), fromPackage = extension.project.ui.prefabs?.find(item => item.id === prefabId);
  assert.ok(fromTemplate && fromPackage);
  assert.deepEqual(fromTemplate, fromPackage);
  assert.ok(extension.manifest.provides.some(item => item.kind === 'prefab' && item.id === prefabId));
  assert.equal(extension.project.ui.prefabInstances?.filter(item => item.prefabId === prefabId).length, instanceCount);
  checkCatalog(sample); checkCatalog(extension.project);
  assert.deepEqual(migrateBundledUiObjects(structuredClone(sample)), sample);
});

test('行旅的两个设置实例保留独立通道、读数接线和事件覆盖，来源更新不覆盖作者文字或位置', () => {
  const sample = shippedTemplate('studio-wayfarer'), [music, sound] = ['wayfarer_music_row', 'wayfarer_sound_row'].map(id => sample.ui.prefabInstances!.find(item => item.id === id)!);
  const definition = sample.ui.prefabs!.find(item => item.id === music.prefabId)!;
  assert.deepEqual([music, sound].map(row => placedPart(sample, row, 'channel').preference), ['musicVolume', 'soundVolume']);
  assert.deepEqual([music, sound].map(row => placedPart(sample, row, 'label').text), ['音乐', '音效']);
  for (const row of [music, sound]) {
    const slider = placedPart(sample, row, 'channel'), owner = sample.ui.components.find(component => component.id === slider.objectId);
    const behavior = owner?.scriptBehaviors?.find(item => item.event === 'show'), target = behavior?.inputs.target;
    assert.ok(owner?.objectRoot && behavior?.definition);
    assert.equal(slider.id, `${row.id}_part_2`);
    assert.ok(target?.source === 'component' && target.componentId === `${row.id}_part_5`);
    assert.ok(sample.blueprints.some(graph => graph.id === behavior.graphId && graph.componentDefinition));
    const changed = owner.scriptBehaviors?.find(item => item.event === 'valueChanged');
    assert.equal(!!changed, row === sound);
    if (changed) assert.equal(changed.sourceId, slider.id);
    assert.ok(placedPart(sample, row, 'background').objectId === row.rootId);
  }
  const newRoot = instantiateUiPrefab(sample, definition.id, 'ui:preferences', {}), extra = sample.ui.prefabInstances!.find(item => item.rootId === newRoot)!;
  setUiPrefabInstanceField(sample, extra.id, 'label', '环境音量');
  setUiPrefabInstanceField(sample, sound.id, 'label', '场景音效');
  const before = sample.ui.components.find(item => item.id === sound.rootId)!;
  before.x = .42;
  const color = definition.exposed.find(item => item.id === 'background')!;
  definition.components.find(item => item.id === color.componentId)!.style!.background = '#334455'; definition.revision++;
  updateUiPrefabInstance(sample, sound.id);
  assert.equal(sample.ui.components.find(item => item.id === sound.rootId)?.x, .42);
  assert.equal(placedPart(sample, sound, 'label').text, '场景音效');
  assert.equal(placedPart(sample, sound, 'channel').preference, 'soundVolume');
  assert.equal(placedPart(sample, sound, 'background').style?.background, '#334455');
  assert.equal(placedPart(sample, extra, 'label').text, '环境音量');
  assert.equal(placedPart(sample, music, 'label').text, '音乐');
  assert.ok(uiPrefabOverrides(sample, sound.id).some(item => item.path === 'text' && item.current === '场景音效'));
  projectSchema.parse(sample);
});

function buttonLibrary(): Project {
  const project = createProject('组件化公开字段');
  const button: UiComponent = { id: 'old_button', kind: 'button', name: '发送', page: 'main', text: '寄出', action: 'start', x: .2, y: .1, width: .3, height: .12,
    assetId: 'stamp', style: { fontSize: 27, background: '#335577' } };
  project.assets.push({ id: 'stamp', name: '印章', kind: 'image', path: 'assets/stamp.png' });
  const definition: UiPrefab = { version: 1, revision: 4, id: 'seal', name: '印章', rootId: button.id, components: [button], graphs: [], animations: [], bindings: [],
    exposed: [['size', 'width'], ['title', 'text'], ['text_size', 'style.fontSize'], ['background', 'style.background'], ['image', 'assetId'], ['hint', 'tooltip']]
      .map(([id, path]) => ({ id, name: id, componentId: button.id, path })) };
  project.ui.prefabs = [definition]; project.schemaVersion = 11;
  return project;
}

test('只含预制体的包也能拆分；背景和图片接到同一个图像，其余字段接到各自成员', () => {
  const project = migrateBundledUiObjects(buttonLibrary()), prefab = project.ui.prefabs![0];
  assert.equal(prefab.revision, 5);
  const root = instantiateUiPrefab(project, prefab.id, 'ui:main', {}), instance = project.ui.prefabInstances!.find(item => item.rootId === root)!;
  assert.equal(placedPart(project, instance, 'size').id, root);
  assert.equal(placedPart(project, instance, 'title').kind, 'text');
  assert.equal(placedPart(project, instance, 'text_size').id, placedPart(project, instance, 'title').id);
  assert.equal(placedPart(project, instance, 'background').kind, 'image');
  assert.equal(placedPart(project, instance, 'background').id, placedPart(project, instance, 'image').id);
  assert.equal(placedPart(project, instance, 'background').objectId, root);
  assert.equal(placedPart(project, instance, 'image').kind, 'image');
  assert.equal(placedPart(project, instance, 'hint').id, instance.ids.old_button);
  for (const [id, value] of [['size', .45], ['text_size', 31], ['image', ''], ['hint', '寄给朋友']] as const) setUiPrefabInstanceField(project, instance.id, id, value);
  assert.equal(placedPart(project, instance, 'size').width, .45);
  assert.equal(placedPart(project, instance, 'title').style?.fontSize, 31);
  assert.equal(placedPart(project, instance, 'image').assetId, undefined);
  assert.equal(placedPart(project, instance, 'hint').tooltip, '寄给朋友');
  const unsupported = buttonLibrary(); unsupported.ui.prefabs![0].components[0].skin = { hideText: true };
  const before = structuredClone(unsupported);
  assert.throws(() => migrateBundledUiObjects(unsupported), /公开字段.*没有对应的目标组件/);
  assert.deepEqual(unsupported, before);
});

test('同包的预制体实例保留其动作，不被页面控制器接管；旧作品的多接收端拆分不会猜测本地覆盖', () => {
  const old = buttonLibrary(), root = instantiateUiPrefab(old, 'seal', 'ui:main', {}), instance = old.ui.prefabInstances![0];
  setUiPrefabInstanceField(old, instance.id, 'title', '送到渡口');
  const migrated = migrateBundledUiObjects(old), latest = migrated.ui.prefabInstances![0];
  const click = placedPart(migrated, latest, 'hint');
  assert.equal(click.id, root); assert.equal(click.action, 'start');
  assert.equal(placedPart(migrated, latest, 'title').text, '送到渡口');
  assert.equal(migrated.ui.components.some(component => component.controller?.routes.some(route => route.targetId === click.id)), false);

  old.ui.prefabs = migrated.ui.prefabs; old.schemaVersion = migrated.schemaVersion;
  const before = structuredClone(old), check = planUiPrefabUpdate(old, instance.id);
  assert.equal(check.candidate, undefined); assert.match(check.problems.join('\n'), /没有唯一对应.*原实例没有被修改/);
  assert.deepEqual(old, before);
});

test('已有对象的旧文字子控件拆分，不会把原布局覆盖误放到新文字组件上', () => {
  const original = createProject(), root: UiComponent = { id: 'card', page: 'main', kind: 'panel', objectRoot: true, text: '', x: .2, y: .2, width: .5, height: .2 };
  const label: UiComponent = { ...root, id: 'title', objectRoot: undefined, kind: 'text', parentId: root.id, name: '标题', text: '初稿', y: .1 };
  const definition: UiPrefab = { version: 1, revision: 1, id: 'card_with_title', name: '文字卡', rootId: root.id, components: [root, label],
    graphs: [], animations: [], bindings: [], exposed: [{ id: 'title_field', name: '标题', path: 'text', componentId: label.id }] };
  original.schemaVersion = 13; original.ui.prefabs = [definition];
  const source = migrateBundledUiObjects(original), placedId = instantiateUiPrefab(original, definition.id, 'ui:main', {}), instance = original.ui.prefabInstances![0];
  const before = placedPart(original, instance, 'title_field'); before.y = .47; before.text = '本地改稿';
  original.ui.prefabs = source.ui.prefabs;
  const plan = planUiPrefabUpdate(original, instance.id);
  assert.deepEqual(plan.problems, []); assert.ok(plan.candidate); assert.ok(plan.changes >= 2);
  const current = plan.candidate, latest = current.ui.prefabInstances![0], after = placedPart(current, latest, 'title_field');
  assert.equal(latest.rootId, placedId); assert.equal(after.id, before.id); assert.equal(after.y, 0); assert.equal(after.text, '本地改稿');
  assert.equal(current.ui.components.find(component => component.id === after.objectId)?.y, .47);
});

function previousKit(): ExtensionSource {
  let previous: Project | undefined;
  wayfarerKitProject(project => { previous = structuredClone(project); });
  assert.ok(previous);
  const metadata = { ...wayfarerKitMetadata, version: bundledUiEditions['studio.wayfarer-kit'].previous };
  const built = buildExtension(previous, wayfarerKitSelection, metadata, {});
  assert.deepEqual(built.problems, []); assert.ok(built.manifest && built.project);
  return { project: built.project, manifest: { ...built.manifest, project: sha256(JSON.stringify(built.project)) } };
}

test('已采用的旧版设置页可升级；有本地改稿时先报告并保留，再由作者明确选择采用新版', () => {
  const source = previousKit(), incoming = bundledSource('studio.wayfarer-kit'), packageId = source.manifest.id, resourceId = 'page_preferences';
  const added = expectCandidate(planExtension(createProject('接收作品'), { kind: 'install', packageId }, source));
  const adopted = expectCandidate(planExtension(added, { kind: 'adopt', packageId, resourceId }));
  const record = adopted.extensions!.installed.find(item => item.id === packageId)!, oldIds = { ...record.idMap };
  const row = adopted.ui.prefabInstances!.find(instance => instance.pageId === 'ui:preferences')!;
  const existing = placedPart(adopted, row, 'label'), snapshot = structuredClone(adopted);
  const clean = expectCandidate(planExtension(adopted, { kind: 'install', packageId }, incoming));
  assert.deepEqual(adopted, snapshot);
  const newRecord = clean.extensions!.installed.find(item => item.id === packageId)!;
  for (const [key, id] of Object.entries(oldIds)) assert.equal(newRecord.idMap[key], id);
  const current = clean.ui.prefabInstances!.find(instance => instance.id === row.id)!;
  assert.ok(clean.ui.components.find(component => component.id === current.rootId)?.objectRoot);
  assert.equal(placedPart(clean, current, 'label').id, existing.id);
  existing.text = '不应覆盖的标题';
  const edited = structuredClone(adopted), upgrade = planExtension(adopted, { kind: 'install', packageId }, incoming), kept = expectCandidate(upgrade);
  assert.deepEqual(adopted, edited);
  assert.ok(upgrade.impacts.some(message => message.includes('保留本地修改')));
  assert.equal(placedPart(kept, row, 'label').text, '不应覆盖的标题');
  assert.equal(kept.ui.prefabInstances!.find(instance => instance.id === row.id)!.rootId, row.rootId);
  const replaced = expectCandidate(planExtension(kept, { kind: 'install', packageId, useIncoming: [resourceId] }, incoming));
  const latest = replaced.ui.prefabInstances!.find(instance => instance.id === row.id)!;
  assert.notEqual(placedPart(replaced, latest, 'label').text, '不应覆盖的标题');
  assert.equal(placedPart(replaced, latest, 'label').id, existing.id);
  projectSchema.parse(replaced);
});

test('自己另放的旧实例不随包静默改写；明确更新后根对象接收布局、原功能组件保留编号和局部改稿', () => {
  const source = previousKit(), incoming = bundledSource('studio.wayfarer-kit'), packageId = source.manifest.id;
  const old = expectCandidate(planExtension(createProject('自有设置页'), { kind: 'install', packageId }, source));
  const record = old.extensions!.installed.find(item => item.id === packageId)!, definitionId = record.idMap.wayfarer_volume_row;
  const root = instantiateUiPrefab(old, definitionId, 'ui:preferences', {}), instance = old.ui.prefabInstances!.find(item => item.rootId === root)!;
  const originalLabel = placedPart(old, instance, 'label'), oldOwner = old.ui.components.find(component => component.id === root)!;
  originalLabel.x = .19; originalLabel.style!.fontSize = 35;
  oldOwner.x = .375; oldOwner.y = .41; oldOwner.width = .57;
  setUiPrefabInstanceField(old, instance.id, 'label', '另一个声音');
  setUiPrefabInstanceField(old, instance.id, 'channel', 'voiceVolume');
  const upgraded = expectCandidate(planExtension(old, { kind: 'install', packageId }, incoming));
  assert.deepEqual(upgraded.ui.prefabInstances!.find(item => item.id === instance.id), instance);
  const before = structuredClone(upgraded), plan = planUiPrefabUpdate(upgraded, instance.id);
  assert.deepEqual(plan.problems, []); assert.ok(plan.candidate); assert.deepEqual(upgraded, before);
  const applied = plan.candidate, latest = applied.ui.prefabInstances!.find(item => item.id === instance.id)!;
  const owner = applied.ui.components.find(component => component.id === latest.rootId)!;
  assert.notEqual(latest.rootId, root); assert.equal(owner.objectRoot, true);
  assert.deepEqual([owner.x, owner.y, owner.width], [.375, .41, .57]);
  const label = placedPart(applied, latest, 'label');
  assert.equal(label.id, originalLabel.id); assert.equal(label.style?.fontSize, 35);
  assert.equal(label.text, '另一个声音'); assert.equal(placedPart(applied, latest, 'channel').preference, 'voiceVolume');
  assert.equal(applied.ui.components.find(component => component.id === label.objectId)?.x, .19);
  assert.equal(placedPart(applied, latest, 'background').id, root);
  projectSchema.parse(applied);

  upgraded.ui.components.push({ id: 'external_note', page: 'preferences', parentId: root, kind: 'text', text: '作品自己添加的子物体', x: 0, y: 0, width: .3, height: .1 });
  const referenced = structuredClone(upgraded), blocked = planUiPrefabUpdate(upgraded, instance.id);
  assert.equal(blocked.candidate, undefined); assert.match(blocked.problems.join('\n'), /外部仍引用.*原实例没有被修改/);
  assert.throws(() => updateUiPrefabInstance(upgraded, instance.id), /先解除关联/);
  assert.deepEqual(upgraded, referenced);
});
